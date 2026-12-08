/**
 * SRS Financial Solutions — Centralized Indian Bank Statement Parser & Financial Engine
 * Dual-environment module (Browser global `window.SRSStatementEngine` + Node CommonJS/ESM interop).
 *
 * Key guarantees:
 * - All monetary arithmetic uses exact integer paise (no IEEE-754 floating-point drift).
 * - Multi-bank dynamic header & column normalization (PDF, XLSX/XLS, CSV, OCR).
 * - Never fabricates missing amounts or balances.
 * - Daily Closing Balance ABB with carry-forward across zero-transaction days.
 * - Context-aware ACH, ECS/ECH, Return/Bounce, Self-Transfer, Repeated Txn & Reconciliation.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.SRSStatementEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ==========================================================================
     1. DECIMAL-SAFE MONETARY ARITHMETIC (INTEGER PAISE)
     ========================================================================== */
  function parseAmountToPaise(raw) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) return null;
      return Math.round(raw * 100);
    }

    let str = String(raw).trim()
      .replace(/[−–—]/g, '-') // unicode minus / dashes
      .replace(/ /g, ' ');
    if (!str || /^-+$/.test(str) || /^n\/?a$/i.test(str) || /^nil$/i.test(str)) {
      return null;
    }

    // Strip currency prefixes and Cr/Dr markers even when glued to digits (e.g. "1,234.00Cr", "Rs.500")
    str = str
      .replace(/^(?:INR|RS\.?|₹)\s*/i, '')
      .replace(/\s*\(?\s*(?:CR|DR)\.?\s*\)?$/i, '')
      .trim();

    let sign = 1;
    // Parenthesized negatives like (1,250.50)
    if (/^\(.*\)$/.test(str)) {
      sign = -1;
      str = str.slice(1, -1).trim();
    }
    // Trailing minus like 1250.50-
    if (str.endsWith('-')) {
      sign = -1;
      str = str.slice(0, -1).trim();
    }
    // Leading minus or plus
    if (str.startsWith('-')) {
      sign = -1;
      str = str.slice(1).trim();
    } else if (str.startsWith('+')) {
      str = str.slice(1).trim();
    }

    // Strip currency symbols & Cr/Dr markers (note: caller handles Dr/Cr meaning where relevant)
    str = str
      .replace(/[₹$]/g, '')
      .replace(/\b(INR|RS\.?|CR\.?|DR\.?)\b/gi, '')
      .replace(/,/g, '')
      .replace(/\s+/g, '');

    if (!str) return null;
    const match = str.match(/^(\d+)(?:\.(\d+))?$/);
    if (!match) return null;

    const whole = Number(match[1]);
    if (!Number.isSafeInteger(whole)) return null;

    const fracRaw = match[2] || '';
    const fracPadded = (fracRaw + '000').slice(0, 3);
    let paisePart = Number(fracPadded.slice(0, 2));
    const thirdDigit = Number(fracPadded[2]);
    if (thirdDigit >= 5) paisePart += 1;

    const total = whole * 100 + paisePart;
    return sign * total;
  }

  function parseBalanceWithDrCr(raw) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'number') return parseAmountToPaise(raw);
    const s = String(raw).trim();
    if (!s) return null;
    const isDr = /DR\.?\s*\)?$/i.test(s) || /\(DR\)/i.test(s);
    const paise = parseAmountToPaise(s);
    if (paise === null) return null;
    if (isDr && paise > 0) return -paise;
    return paise;
  }

  function paiseToRupees(paise) {
    if (paise === null || paise === undefined || !Number.isFinite(paise)) return null;
    return Number((paise / 100).toFixed(2));
  }

  function formatINR(paise, opts = {}) {
    if (paise === null || paise === undefined || !Number.isFinite(paise)) {
      return opts.fallback || 'N/A';
    }
    const neg = paise < 0;
    const absRupees = Math.abs(paise) / 100;
    const showDecimals = opts.decimals !== undefined ? opts.decimals : (Math.abs(paise) % 100 !== 0 || opts.alwaysDecimals);
    const formatted = absRupees.toLocaleString('en-IN', {
      minimumFractionDigits: showDecimals ? 2 : 0,
      maximumFractionDigits: 2
    });
    const prefix = opts.noSymbol ? '' : '₹ ';
    return `${neg ? '-' : ''}${prefix}${formatted}`;
  }

  /* ==========================================================================
     2. DATE PARSING & NORMALIZATION (INDIAN DD/MM/YYYY PREFERENCE)
     ========================================================================== */
  const MONTHS = {
    jan: 1, january: 1,
    feb: 2, february: 2,
    mar: 3, march: 3,
    apr: 4, april: 4,
    may: 5,
    jun: 6, june: 6,
    jul: 7, july: 7,
    aug: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    oct: 10, october: 10,
    nov: 11, november: 11,
    dec: 12, december: 12
  };

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function isValidYMD(y, m, d) {
    if (y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return false;
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
  }

  function normalizeYear(y) {
    if (y < 100) return y >= 70 ? 1900 + y : 2000 + y;
    return y;
  }

  function excelSerialToIso(serial) {
    if (typeof serial !== 'number' || serial < 20000 || serial > 80000) return null;
    const utcDays = Math.floor(serial - 25569);
    const dt = new Date(utcDays * 86400000);
    if (Number.isNaN(dt.getTime())) return null;
    return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
  }

  function parseDateToISO(raw, preferMDY = false) {
    if (raw === null || raw === undefined) return null;
    if (typeof raw === 'number') return excelSerialToIso(raw);
    if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
      return `${raw.getFullYear()}-${pad2(raw.getMonth() + 1)}-${pad2(raw.getDate())}`;
    }

    let str = String(raw).trim();
    if (!str) return null;
    // Strip trailing time like "15/01/2026 14:22:10" or "2026-01-15T10:00:00Z"
    str = str.replace(/[T ]\d{1,2}:\d{2}(:\d{2})?(\.\d+)?Z?$/i, '').trim();

    // Pure numeric Excel serial string
    if (/^\d{5}$/.test(str)) {
      return excelSerialToIso(Number(str));
    }

    // YYYY-MM-DD or YYYY/MM/DD
    let m = str.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (m) {
      const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
      if (isValidYMD(y, mo, d)) return `${y}-${pad2(mo)}-${pad2(d)}`;
    }

    // DD-MMM-YYYY or DD MMM YYYY or DD-MMM-YY or DD/MMM/YYYY
    m = str.match(/^(\d{1,2})[\s./-]*([A-Za-z]{3,9})[\s.,/-]+(\d{2,4})$/);
    if (m) {
      const d = Number(m[1]);
      const mo = MONTHS[m[2].toLowerCase()];
      const y = normalizeYear(Number(m[3]));
      if (mo && isValidYMD(y, mo, d)) return `${y}-${pad2(mo)}-${pad2(d)}`;
    }

    // MMM DD, YYYY
    m = str.match(/^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{2,4})$/);
    if (m) {
      const mo = MONTHS[m[1].toLowerCase()];
      const d = Number(m[2]);
      const y = normalizeYear(Number(m[3]));
      if (mo && isValidYMD(y, mo, d)) return `${y}-${pad2(mo)}-${pad2(d)}`;
    }

    // Numeric DD/MM/YYYY, DD-MM-YYYY, DD.MM.YY (or MDY if flagged)
    m = str.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
    if (m) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      const y = normalizeYear(Number(m[3]));
      let d = a, mo = b;
      if (preferMDY || (b > 12 && a <= 12)) {
        mo = a;
        d = b;
      }
      if (isValidYMD(y, mo, d)) return `${y}-${pad2(mo)}-${pad2(d)}`;
      // Fallback flip
      if (isValidYMD(y, a, b)) return `${y}-${pad2(a)}-${pad2(b)}`;
    }

    return null;
  }

  function detectPreferMDY(rawDates) {
    let sawSecondGt12 = false;
    let sawFirstGt12 = false;
    for (const r of rawDates) {
      const s = String(r || '').trim().replace(/[T ]\d{1,2}:\d{2}.*$/, '');
      const m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
      if (!m) continue;
      const a = Number(m[1]), b = Number(m[2]);
      if (a > 12) sawFirstGt12 = true;
      if (b > 12) sawSecondGt12 = true;
    }
    return sawSecondGt12 && !sawFirstGt12;
  }

  /* ==========================================================================
     3. BANK & ACCOUNT METADATA DETECTION
     ========================================================================== */
  const BANK_SIGNATURES = [
    { name: 'State Bank of India', patterns: [/STATE BANK OF INDIA/i, /\bSBI\b/i, /\bSBIN0\w+/i] },
    { name: 'HDFC Bank', patterns: [/HDFC BANK/i, /\bHDFC0\w+/i] },
    { name: 'ICICI Bank', patterns: [/ICICI BANK/i, /\bICIC0\w+/i] },
    { name: 'Axis Bank', patterns: [/AXIS BANK/i, /\bUTIB0\w+/i] },
    { name: 'Kotak Mahindra Bank', patterns: [/KOTAK MAHINDRA/i, /\bKKBK0\w+/i] },
    { name: 'Punjab National Bank', patterns: [/PUNJAB NATIONAL BANK/i, /\bPNB\b/i, /\bPUNB0\w+/i] },
    { name: 'Bank of Baroda', patterns: [/BANK OF BARODA/i, /\bBARB0\w+/i, /\bbankofbaroda\b/i] },
    { name: 'Canara Bank', patterns: [/CANARA BANK/i, /\bCNRB0\w+/i] },
    { name: 'Union Bank of India', patterns: [/UNION BANK OF INDIA/i, /\bUBIN0\w+/i] },
    { name: 'Bank of India', patterns: [/\bBANK OF INDIA\b/i, /\bBKID0\w+/i] },
    { name: 'Indian Bank', patterns: [/\bINDIAN BANK\b/i, /\bIDIB0\w+/i] },
    { name: 'IDFC FIRST Bank', patterns: [/IDFC\s*FIRST/i, /\bIDFB0\w+/i] },
    { name: 'Federal Bank', patterns: [/FEDERAL BANK/i, /\bFDRL0\w+/i] },
    { name: 'IndusInd Bank', patterns: [/INDUSIND BANK/i, /\bINDB0\w+/i] },
    { name: 'Yes Bank', patterns: [/YES BANK/i, /\bYESB0\w+/i] },
    { name: 'AU Small Finance Bank', patterns: [/AU SMALL FINANCE/i, /\bAUBL0\w+/i] },
    { name: 'Standard Chartered', patterns: [/STANDARD CHARTERED/i, /\bSCBL0\w+/i] }
  ];

  // Lines naming a bank by full name, IFSC prefix or website (not bare acronyms, which occur in UPI handles)
  function bankStrongHits(text, bankName) {
    const bank = BANK_SIGNATURES.find(b => b.name === bankName);
    if (!bank) return 0;
    const strong = bank.patterns.filter(rx => !/^\\b[A-Z]{2,5}\\b$/.test(rx.source));
    return String(text || '').split(/\r?\n/).filter(l => strong.some(rx => rx.test(l))).length;
  }

  function detectBankName(text, fileName = '') {
    const headerSlice = String(text || '').split(/\r?\n/).slice(0, 5).join('\n').slice(0, 500);
    // 1. Prefer bank name / IFSC appearing in the statement header before transaction rows
    for (const bank of BANK_SIGNATURES) {
      if (bank.patterns.some(rx => rx.test(headerSlice))) {
        return bank.name;
      }
    }
    // 2. Check filename hints (e.g. hdfc_q1.pdf, sbi_statement.csv)
    const fname = String(fileName || '').replace(/[_-]+/g, ' ');
    for (const bank of BANK_SIGNATURES) {
      const shortToken = bank.name.split(/\s+/)[0];
      if (bank.patterns.some(rx => rx.test(fname)) || (shortToken.length >= 3 && new RegExp(`\\b${shortToken}\\b`, 'i').test(fname))) {
        return bank.name;
      }
    }
    // 3. The statement's own text outside transaction narrations (UPI / NEFT lines name other banks);
    //    the bank mentioned on the most such lines wins
    const ownLines = String(text || '').split(/\r?\n/).filter(l =>
      !/^\s*\d{1,2}[-\/. ](?:\d{1,2}|[A-Za-z]{3,9})[-\/. ]\d{2,4}\b/.test(l) &&
      !/\b(UPI|NEFT|IMPS|RTGS|NACH|ACH|ECS|MMT|TRF|TRANSFER|BY\s+CLG|TO\s+CLG)\b|@/i.test(l));
    let bestBank = null;
    let bestHits = 0;
    for (const bank of BANK_SIGNATURES) {
      // Bare acronyms (SBI, PNB) also appear inside UPI handles such as "@oksbi" — count only full names, IFSC codes and sites
      const strong = bank.patterns.filter(rx => !/^\\b[A-Z]{2,5}\\b$/.test(rx.source));
      const hits = ownLines.filter(l => strong.some(rx => rx.test(l))).length;
      if (hits > bestHits) {
        bestBank = bank.name;
        bestHits = hits;
      }
    }
    if (bestBank) return bestBank;
    const fullText = String(text || '');
    for (const bank of BANK_SIGNATURES) {
      if (bank.patterns.some(rx => rx.test(fullText))) {
        return bank.name;
      }
    }
    return 'Indian Bank Statement';
  }

  function extractMaskedAccount(text) {
    if (!text) return null;
    const match = text.match(/(?:a\/c|account|acct)\s*(?:no\.?|number|#|:)?\s*[:\-]?\s*([xX*\d]{6,18})/i);
    if (!match) return null;
    const raw = match[1].replace(/\s+/g, '');
    const last4 = raw.slice(-4);
    return `XXXX-XXXX-${last4}`;
  }

  function extractAccountHolderName(text) {
    if (!text) return null;
    const m = text.match(/(?:account\s*holder|customer\s*name|name)\s*[:\-]\s*([A-Za-z][A-Za-z.\s]{1,48}?)(?=\s{2,}|\s+(?:Account|A\/C|Acct|Branch|IFSC|Statement|Period|Customer|CIF|Date|Mobile|Phone|Contact|Address)\b|\r|\n|$)/i);
    if (!m) return null;
    return m[1].replace(/\s+/g, ' ').trim();
  }

  function extractMobileNumber(text) {
    if (!text) return null;
    const labeled = text.match(/(?:mobile|mob|phone|contact|registered\s*mobile|tel)(?:\s*(?:no\.?|number|#))?\s*[:\-]?\s*((?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5})/i);
    if (labeled) {
      const digits = labeled[1].replace(/\D/g, '').slice(-10);
      if (/^[6-9]\d{9}$/.test(digits)) return `+91 ${digits}`;
    }
    return null;
  }

  function extractHeaderBalances(text) {
    const res = { openingBalancePaise: null, closingBalancePaise: null };
    if (!text) return res;
    const openMatch = text.match(/(?:opening|brought\s*forward|b\/f|initial)\s*(?:balance|bal)?\s*[:\-]?\s*([₹RsINR\d,.\s()-]+(?:Cr|Dr)?)/i);
    if (openMatch) {
      const p = parseBalanceWithDrCr(openMatch[1]);
      if (p !== null) res.openingBalancePaise = p;
    }
    const closeMatch = text.match(/(?:closing|ending|carried\s*forward|c\/f|final)\s*(?:balance|bal)?\s*[:\-]?\s*([₹RsINR\d,.\s()-]+(?:Cr|Dr)?)/i);
    if (closeMatch) {
      const p = parseBalanceWithDrCr(closeMatch[1]);
      if (p !== null) res.closingBalancePaise = p;
    }
    return res;
  }

  /* ==========================================================================
     4. FLEXIBLE HEADER MAPPING & ROW NORMALIZATION (CSV / XLSX / 2D ARRAYS)
     ========================================================================== */
  const HEADER_SYNONYMS = {
    date: ['date', 'txn date', 'transaction date', 'tran date', 'tx date', 'post date', 'posting date', 'txn dt', 'tran dt', 'trans date'],
    valueDate: ['value date', 'val date', 'value dt', 'val dt'],
    description: ['description', 'narration', 'narrative', 'transaction narration', 'transaction details', 'particulars', 'transaction particulars', 'remarks', 'details', 'txn details', 'transaction remarks', 'memo', 'transaction description'],
    reference: ['ref no', 'reference', 'reference no', 'chq/ref no', 'chq./ref.no.', 'cheque no', 'utr', 'ref/cheque no', 'transaction id', 'txn ref', 'inst no', 'chq no'],
    debit: ['debit', 'debits', 'paid out', 'money out', 'withdrawl', 'debit amount', 'withdrawal', 'withdrawal amt', 'withdrawal amt.', 'withdrawals', 'dr', 'dr.', 'debit(rs)', 'debit (inr)', 'debit amt'],
    credit: ['credit', 'credits', 'paid in', 'money in', 'credit amount', 'deposit', 'deposit amt', 'deposit amt.', 'deposits', 'cr', 'cr.', 'credit(rs)', 'credit (inr)', 'credit amt'],
    amount: ['amount', 'txn amount', 'transaction amount', 'amount(inr)', 'amount (rs)'],
    type: ['type', 'dr/cr', 'cr/dr', 'debit/credit', 'credit/debit', 'tran type', 'dr cr', 'cr dr', 'txn type', 'transaction type', 'd/c'],
    balance: ['balance', 'closing balance', 'running balance', 'available balance', 'bal', 'balance(inr)', 'balance (rs)', 'closing bal']
  };

  function normHeaderCell(h) {
    return String(h || '')
      .toLowerCase()
      .replace(/\(inr\)|\(rs\.?\)|₹/g, '')
      .replace(/[^a-z0-9/ ]+/g, ' ')
      .replace(/\s*\/\s*/g, '/')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function mapHeaderColumns(rowCells) {
    const map = {};
    const scores = {};

    rowCells.forEach((cell, idx) => {
      const norm = normHeaderCell(cell);
      if (!norm) return;
      for (const [field, aliases] of Object.entries(HEADER_SYNONYMS)) {
        for (const alias of aliases) {
          if (norm === alias || norm.startsWith(alias + ' ') || norm.endsWith(' ' + alias)) {
            const score = norm === alias ? 3 : 1;
            if (!scores[field] || score > scores[field]) {
              map[field] = idx;
              scores[field] = score;
            }
          }
        }
      }
    });

    // If debit & credit matched same col accidentally, clear
    if (map.debit !== undefined && map.debit === map.credit) {
      delete map.debit;
      delete map.credit;
    }

    // "DEBIT/CREDIT (₹)" with no other money column is a signed amount column (+500.00 / -500.00),
    // not a Dr/Cr marker column
    if (map.type !== undefined && map.amount === undefined && map.debit === undefined && map.credit === undefined &&
        /₹|\b(rs|inr|amt|amount)\b/i.test(String(rowCells[map.type] || ''))) {
      map.amount = map.type;
      delete map.type;
    }

    return map;
  }

  function findHeaderRowIndex(matrix) {
    let bestIdx = -1;
    let bestScore = 0;
    const limit = Math.min(matrix.length, 45);
    for (let i = 0; i < limit; i++) {
      const row = matrix[i];
      if (!Array.isArray(row) || row.length < 3) continue;
      const map = mapHeaderColumns(row);
      const hasDate = map.date !== undefined;
      const hasDesc = map.description !== undefined;
      const hasMoney = (map.debit !== undefined && map.credit !== undefined) || map.amount !== undefined || map.debit !== undefined || map.credit !== undefined;
      const score = (hasDate ? 2 : 0) + (hasDesc ? 2 : 0) + (hasMoney ? 2 : 0) + (map.balance !== undefined ? 1 : 0) + (map.reference !== undefined ? 0.5 : 0);
      if (score > bestScore && score >= 4) {
        bestScore = score;
        bestIdx = i;
      }
    }
    return bestIdx;
  }

  function isSummaryOrHeaderNoise(desc, rawRowText) {
    const d = String(desc || '').trim();
    const combined = `${d} ${rawRowText || ''}`.trim();
    if (!combined) return 'empty';

    if (/^(opening\s*balance|b\/f|brought\s*forward|balance\s*b\/f)\b/i.test(d)) return 'opening_balance';
    if (/^(closing\s*balance|c\/f|carried\s*forward|balance\s*c\/f|ending\s*balance)\b/i.test(d)) return 'closing_balance';
    if (/^(total|sub\s*total|grand\s*total|statement\s*total|page\s*total|closing\s*summary)\b/i.test(d)) return 'summary';
    if (/^(date|txn\s*date|transaction\s*date)\s*(value\s*date)?\s*(description|narration|particulars)/i.test(combined)) return 'repeated_header';
    return null;
  }

  const MONEY_TOKEN_RX = /\(?-?(?:₹|Rs\.?|INR)?\s?\d{1,3}(?:,\d{2,3})*(?:\.\d{1,2})\)?(?:\s?(?:Cr|Dr|CR|DR)\.?)?(?![\d])|\(?-?(?:₹|Rs\.?|INR)?\s?\d+\.\d{2}\)?(?:\s?(?:Cr|Dr|CR|DR)\.?)?(?![\d])/g;

  function directionOf(debitPaise, creditPaise) {
    if (debitPaise > 0 && creditPaise === 0) return 'debit';
    if (creditPaise > 0 && debitPaise === 0) return 'credit';
    if (debitPaise > 0 && creditPaise > 0) return 'mixed';
    return 'other';
  }

  function isFooterNoise(text) {
    return /^(page\s*(no\.?|number)?\s*[:.]?\s*\d+|this is a (system|computer)[- ]generated|computer generated|\*+\s*end of statement|end of statement|generated on|statement generated|registered office|for any queries|customer care|toll free|please do not|unless the constituent|https?:\/\/|www\.)/i.test(String(text || '').trim());
  }

  function normalizeMatrixToTransactions(matrix, contextMeta = {}) {
    const warnings = [];
    if (!Array.isArray(matrix) || matrix.length === 0) {
      return { transactions: [], warnings: ['No tabular rows found in statement.'], openingBalancePaise: null, statedClosingBalancePaise: null };
    }

    const headerIdx = findHeaderRowIndex(matrix);
    if (headerIdx === -1) {
      return {
        transactions: [],
        warnings: ['Could not identify standard bank statement column headers (Date, Description/Narration, Debit/Credit/Amount).'],
        openingBalancePaise: null,
        statedClosingBalancePaise: null
      };
    }

    const colMap = mapHeaderColumns(matrix[headerIdx]);
    const preHeaderText = matrix.slice(0, headerIdx).map(r => (Array.isArray(r) ? r.join(' ') : '')).join('\n');
    const postText = matrix.slice(headerIdx + 1).map(r => (Array.isArray(r) ? r.join(' ') : '')).join('\n');
    const fullText = `${preHeaderText}\n${postText}`;

    let detectedBank = contextMeta.bankName || detectBankName(preHeaderText, contextMeta.fileName || '');
    if (detectedBank === 'Indian Bank Statement') {
      detectedBank = detectBankName(fullText, contextMeta.fileName || '');
    }
    const maskedAccount = contextMeta.maskedAccount || extractMaskedAccount(preHeaderText);
    const holderName = contextMeta.holderName || extractAccountHolderName(preHeaderText);
    const mobileNumber = contextMeta.mobileNumber || extractMobileNumber(preHeaderText);
    const headerBals = extractHeaderBalances(preHeaderText);

    let openingBalancePaise = headerBals.openingBalancePaise;
    let statedClosingBalancePaise = headerBals.closingBalancePaise;

    // Collect raw dates to detect DD/MM vs MM/DD preference
    const rawDateCol = [];
    for (let i = headerIdx + 1; i < matrix.length; i++) {
      const r = matrix[i];
      if (Array.isArray(r) && colMap.date !== undefined) rawDateCol.push(r[colMap.date]);
    }
    const preferMDY = detectPreferMDY(rawDateCol);

    const transactions = [];
    let skippedSummaryRows = 0;
    let skippedHeaderRows = 0;

    for (let i = headerIdx + 1; i < matrix.length; i++) {
      const row = matrix[i];
      if (!Array.isArray(row) || row.every(c => String(c || '').trim() === '')) continue;

      const rawDate = colMap.date !== undefined ? row[colMap.date] : null;
      const rawValDate = colMap.valueDate !== undefined ? row[colMap.valueDate] : null;
      let rawDesc = colMap.description !== undefined ? String(row[colMap.description] || '').replace(/\s+/g, ' ').trim() : '';
      let rawRef = colMap.reference !== undefined ? String(row[colMap.reference] || '').trim() : '';
      // A short narration printed right after the reference can arrive as one text piece in the
      // reference column ("A123456 BY CASH") — split it back into reference + narration
      if (!rawDesc && colMap.description !== undefined) {
        const m = rawRef.match(/^([A-Za-z]*\d[\w\/-]*)\s+(\S.*)$/);
        if (m) {
          rawRef = m[1];
          rawDesc = m[2].replace(/\s+/g, ' ').trim();
        }
      }
      const rawBal = colMap.balance !== undefined ? row[colMap.balance] : null;

      // Skip repeated header row
      const rowMapCheck = mapHeaderColumns(row);
      if (rowMapCheck.date !== undefined && rowMapCheck.description !== undefined && (rowMapCheck.debit !== undefined || rowMapCheck.credit !== undefined || rowMapCheck.amount !== undefined)) {
        skippedHeaderRows++;
        continue;
      }

      const rowText = row.join(' ');
      // End-of-statement summary block (e.g. "STATEMENT SUMMARY", "Opening Balance  Dr Count  Cr Count ... Closing Bal")
      if (/statement\s+summary|account\s+summary|summary\s+of\s+(account|transactions)/i.test(rowText) ||
          (/opening\s*bal/i.test(rowText) && /closing\s*bal/i.test(rowText)) ||
          /\b(dr|debit)\s*count\b.*\b(cr|credit)\s*count\b/i.test(rowText)) {
        if (transactions.length > 0) break;
        continue;
      }
      // "Opening Balance" printed in an amount column (narration cell empty, no date) is still the opening line
      const noiseType = isSummaryOrHeaderNoise(rawDesc || (!parseDateToISO(rawDate, preferMDY) ? rowText.replace(/\s+/g, ' ').trim() : ''), rowText);
      const balPaise = parseBalanceWithDrCr(rawBal);

      if (noiseType === 'opening_balance') {
        if (balPaise !== null) openingBalancePaise = balPaise;
        else {
          const fallbackAmt = parseBalanceWithDrCr(row[colMap.credit] || row[colMap.amount] || row[colMap.debit]);
          if (fallbackAmt !== null) openingBalancePaise = fallbackAmt;
        }
        skippedSummaryRows++;
        continue;
      }
      if (noiseType === 'closing_balance') {
        if (balPaise !== null) statedClosingBalancePaise = balPaise;
        else {
          const fallbackAmt = parseBalanceWithDrCr(row[colMap.credit] || row[colMap.amount] || row[colMap.debit]);
          if (fallbackAmt !== null) statedClosingBalancePaise = fallbackAmt;
        }
        skippedSummaryRows++;
        continue;
      }
      if (noiseType === 'summary' || noiseType === 'repeated_header') {
        skippedSummaryRows++;
        continue;
      }

      let isoDate = parseDateToISO(rawDate, preferMDY);
      // A wrapped narration fragment can land in the date cell ("01-04-2025 xyz@okbank", "01-04-20251234-567"):
      // read the leading date and give the rest back to the narration
      if (!isoDate && rawDate) {
        const cell = String(rawDate).trim();
        const DATE_PART = String.raw`\d{1,2}[-\/. ](?:\d{1,2}|[A-Za-z]{3,9})[-\/. ,]*(?:\d{4}|\d{2}(?!\d))`;
        const lead = cell.match(new RegExp(`^(${DATE_PART})\\s*(\\S.*)$`));      // "01-04-2025 xyz@okbank"
        const trail = cell.match(new RegExp(`^(\\S.{0,20}?)\\s+(${DATE_PART})$`)); // "AB 03-04-2025"
        const split = lead ? { date: lead[1], extra: lead[2] } : trail ? { date: trail[2], extra: trail[1] } : null;
        const parsed = split ? parseDateToISO(split.date, preferMDY) : null;
        if (parsed) {
          isoDate = parsed;
          rawDesc = `${rawDesc} ${split.extra}`.replace(/\s+/g, ' ').trim();
        }
      }
      const isoValueDate = parseDateToISO(rawValDate, preferMDY);

      let debitPaise = 0;
      let creditPaise = 0;
      let amountDirectionKnown = false;

      if (colMap.debit !== undefined || colMap.credit !== undefined) {
        const dRaw = colMap.debit !== undefined ? row[colMap.debit] : null;
        const cRaw = colMap.credit !== undefined ? row[colMap.credit] : null;
        const dParsed = parseAmountToPaise(dRaw);
        const cParsed = parseAmountToPaise(cRaw);
        if (dParsed !== null && dParsed !== 0) {
          debitPaise = Math.abs(dParsed);
          amountDirectionKnown = true;
        }
        if (cParsed !== null && cParsed !== 0) {
          creditPaise = Math.abs(cParsed);
          amountDirectionKnown = true;
        }
      }

      let rawAmountPaise = null; // unsigned amount whose Dr/Cr direction is not yet known
      let balPaiseFinal = balPaise;
      let amountFromFallback = false;

      if (!amountDirectionKnown && colMap.amount !== undefined) {
        const aRaw = String(row[colMap.amount] ?? '').trim();
        const typeRaw = colMap.type !== undefined ? String(row[colMap.type] || '').trim() : '';
        const aParsed = parseAmountToPaise(aRaw);

        if (aParsed !== null) {
          const combinedType = `${typeRaw} ${aRaw}`.toUpperCase();
          if (/\b(DR|DEBIT|WITHDRAWAL|D)\b/.test(combinedType)) {
            debitPaise = Math.abs(aParsed);
            amountDirectionKnown = true;
          } else if (/\b(CR|CREDIT|DEPOSIT|C)\b/.test(combinedType)) {
            creditPaise = Math.abs(aParsed);
            amountDirectionKnown = true;
          } else if (aParsed < 0) {
            debitPaise = Math.abs(aParsed);
            amountDirectionKnown = true;
          } else if (aParsed > 0) {
            // Check narration direction if no type column
            if (colMap.type === undefined && colMap.debit === undefined && colMap.credit === undefined) {
              // Signed convention: positive = credit
              creditPaise = aParsed;
              amountDirectionKnown = true;
            } else {
              // Direction unknown — resolved later from the running balance / narration
              rawAmountPaise = aParsed;
            }
          }
        }
      }

      // Fallback: amounts / balance that landed in a non-money cell (common in PDF column drift)
      if (debitPaise === 0 && creditPaise === 0 && rawAmountPaise === null) {
        const skipCols = new Set([colMap.date, colMap.valueDate, colMap.balance, colMap.debit, colMap.credit, colMap.amount].filter(v => v !== undefined));
        const tokens = [];
        row.forEach((cell, ci) => {
          if (skipCols.has(ci)) return;
          const cellStr = String(cell ?? '');
          for (const m of cellStr.matchAll(MONEY_TOKEN_RX)) tokens.push({ ci, text: m[0], index: m.index });
        });
        if (tokens.length) {
          if (balPaiseFinal === null && tokens.length >= 2) {
            balPaiseFinal = parseBalanceWithDrCr(tokens[tokens.length - 1].text);
            tokens.pop();
          }
          amountFromFallback = true;
          const amtTok = tokens[tokens.length - 1];
          const amt = parseAmountToPaise(amtTok.text);
          if (amt !== null && amt !== 0) {
            if (/CR\.?\s*\)?$/i.test(amtTok.text)) creditPaise = Math.abs(amt);
            else if (/DR\.?\s*\)?$/i.test(amtTok.text)) debitPaise = Math.abs(amt);
            else rawAmountPaise = Math.abs(amt);
          }
        }
      }

      const hasMoney = debitPaise > 0 || creditPaise > 0 || rawAmountPaise !== null || balPaiseFinal !== null;
      const lastTxn = transactions.length ? transactions[transactions.length - 1] : null;

      // Rows without a date
      if (!isoDate) {
        if (!hasMoney) {
          // Multi-line narration continuation
          if (lastTxn && rawDesc && !/^\d+$/.test(rawDesc) && !isFooterNoise(rawDesc)) {
            lastTxn.description = `${lastTxn.description} ${rawDesc}`.trim();
          }
          continue;
        }
        // Amount line that belongs to the previous dated line (date & amounts printed on separate lines)
        if (lastTxn && lastTxn.debitPaise === 0 && lastTxn.creditPaise === 0 && lastTxn.rawAmountPaise === null && lastTxn.balancePaise === null) {
          lastTxn.debitPaise = debitPaise;
          lastTxn.creditPaise = creditPaise;
          lastTxn.rawAmountPaise = rawAmountPaise;
          lastTxn.balancePaise = balPaiseFinal;
          if (rawDesc) lastTxn.description = `${lastTxn.description === 'Transaction (No Description)' ? '' : lastTxn.description} ${rawDesc}`.trim();
          if (!lastTxn.reference && rawRef) lastTxn.reference = rawRef;
          continue;
        }
        // Statements that print the date only once per day: inherit previous transaction date
        if (lastTxn && lastTxn.date) {
          isoDate = lastTxn.date;
        } else {
          warnings.push(`Row ${i + 1}: Could not parse transaction date "${String(rawDate || '')}".`);
        }
      }

      transactions.push({
        sourceRowIndex: i + 1,
        date: isoDate,
        rawDate: rawDate !== null && rawDate !== undefined ? String(rawDate) : '',
        valueDate: isoValueDate,
        description: rawDesc || 'Transaction (No Description)',
        reference: rawRef || null,
        debitPaise,
        creditPaise,
        rawAmountPaise,
        lowConfidenceAmount: amountFromFallback,
        balancePaise: balPaiseFinal,
        direction: directionOf(debitPaise, creditPaise)
      });
    }

    // Drop dated rows that carry no amount and no balance at all (headings / stray text lines)
    for (let k = transactions.length - 1; k >= 0; k--) {
      const t = transactions[k];
      if (t.debitPaise === 0 && t.creditPaise === 0 && t.rawAmountPaise === null && t.balancePaise === null) {
        transactions.splice(k, 1);
      }
    }

    if (skippedHeaderRows > 0) {
      warnings.push(`Filtered ${skippedHeaderRows} repeated table header row(s).`);
    }

    return {
      transactions,
      warnings,
      bankName: detectedBank,
      maskedAccount,
      holderName,
      mobileNumber,
      openingBalancePaise,
      statedClosingBalancePaise,
      skippedSummaryRows,
      skippedHeaderRows
    };
  }

  function normalizeObjectRows(objects, contextMeta = {}) {
    if (!Array.isArray(objects) || objects.length === 0) {
      return normalizeMatrixToTransactions([], contextMeta);
    }
    const headers = Object.keys(objects[0]);
    const matrix = [headers, ...objects.map(obj => headers.map(h => obj[h]))];
    return normalizeMatrixToTransactions(matrix, contextMeta);
  }

  /* ==========================================================================
     5. PDF COORDINATE TEXT RECONSTRUCTION & OCR LINE PARSER
     ========================================================================== */
  // Amounts with decimals ("1,250.50", "99.00 Cr") or comma-grouped whole rupees ("1,25,000")
  const PURE_MONEY_RX = /^\(?-?(?:₹|Rs\.?|INR)?\s?(?:(?:\d{1,3}(?:,\d{2,3})+|\d+)\.\d{1,2}|\d{1,3}(?:,\d{2,3})+)\)?(?:\s?(?:Cr|Dr|CR|DR)\.?)?$/;
  const PURE_DATE_RX = /^(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[\s./-][A-Za-z]{3,9}[\s./,-]*\d{2,4})$/;

  function splitWideItems(items) {
    // Some PDFs emit several columns as a single string separated by runs of spaces
    const out = [];
    for (const it of items) {
      const str = String(it.str || '');
      if (!/\S\s{2,}\S/.test(str)) {
        out.push(it);
        continue;
      }
      const charW = (it.width || str.length * 4) / Math.max(1, str.length);
      const re = /\S+(?:\s\S+)*/g;
      let m;
      while ((m = re.exec(str)) !== null) {
        out.push({ ...it, str: m[0], x: it.x + m.index * charW, width: m[0].length * charW });
      }
    }
    return out;
  }

  function clusterHeaderTokens(lines, tolFactor = 0.45) {
    // lines: array of item arrays (1 or 2 physical lines). Merge tokens that touch / overlap horizontally.
    const toks = [];
    lines.forEach((items, li) => {
      for (const it of items) {
        const text = String(it.str || '').trim();
        if (!text) continue;
        toks.push({ text, li, x: it.x, rightX: it.x + (it.width || text.length * 4), h: it.h || 8 });
      }
    });
    toks.sort((a, b) => a.x - b.x);
    const groups = [];
    for (const t of toks) {
      const g = groups[groups.length - 1];
      const tol = tolFactor > 0 ? Math.max(1.5, tolFactor * t.h) : 0.5;
      if (g && t.x <= g.rightX + tol) {
        g.toks.push(t);
        g.rightX = Math.max(g.rightX, t.rightX);
      } else {
        groups.push({ x: t.x, rightX: t.rightX, toks: [t] });
      }
    }
    return groups.map(g => ({
      text: g.toks.slice().sort((a, b) => a.li - b.li || a.x - b.x).map(t => t.text).join(' '),
      x: g.x,
      rightX: g.rightX
    }));
  }

  function headerQuality(map) {
    const keys = Object.keys(map);
    if (map.date === undefined) return 0;
    if (map.debit === undefined && map.credit === undefined && map.amount === undefined) return 0;
    if (keys.length < 3) return 0;
    return keys.length + (map.debit !== undefined && map.credit !== undefined ? 2 : 0) + (map.balance !== undefined ? 1 : 0) + (map.description !== undefined ? 1 : 0);
  }

  function mergeTouchingItems(items) {
    // Some PDFs emit one glyph (or word fragment) per text item — re-join fragments that touch
    const sorted = [...items].sort((a, b) => a.x - b.x);
    const out = [];
    for (const it of sorted) {
      const str = String(it.str || '');
      const w = it.width || str.length * 4;
      const last = out[out.length - 1];
      if (last) {
        const lastRight = last.x + last.width;
        const tol = Math.max(0.6, 0.12 * (it.h || 8));
        if (it.x - lastRight <= tol && it.x >= last.x) {
          last.str += str;
          last.width = Math.max(lastRight, it.x + w) - last.x;
          continue;
        }
      }
      out.push({ ...it, str, width: w });
    }
    return out;
  }

  function buildPdfLines(pagesItems) {
    const allLines = [];
    let fullText = '';
    for (let pIdx = 0; pIdx < pagesItems.length; pIdx++) {
      const items = splitWideItems((pagesItems[pIdx] || []).filter(it => it && String(it.str || '').trim() !== ''));
      // Group by y (PDF y grows upwards; higher y = top of page)
      const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
      const yGroups = [];
      for (const it of sorted) {
        const tol = Math.max(2, Math.min(4, (it.h || 8) * 0.45));
        let group = yGroups.find(g => Math.abs(g.y - it.y) <= tol);
        if (!group) {
          group = { y: it.y, items: [] };
          yGroups.push(group);
        }
        group.items.push(it);
      }
      yGroups.sort((a, b) => b.y - a.y);
      for (const g of yGroups) {
        const merged = mergeTouchingItems(g.items).map(i => ({ ...i, str: i.str.trim() })).filter(i => i.str);
        const lineText = merged.map(i => i.str).join(' ').replace(/\s+/g, ' ').trim();
        if (!lineText || /^page\s+\d+\s*(of\s*\d+)?$/i.test(lineText)) continue;
        allLines.push({ page: pIdx + 1, y: g.y, items: merged, text: lineText });
      }
    }
    // Page masthead / footer: the same text at the same height on most pages (address block,
    // "Account Type … (1234)", disclaimers). Flag them so they never become transactions.
    const pageCount = pagesItems.length;
    if (pageCount >= 3) {
      const freq = new Map();
      const keyOf = (l) => Math.round(l.y / 2) + '|' + l.text;
      for (const l of allLines) {
        const k = keyOf(l);
        if (!freq.has(k)) freq.set(k, new Set());
        freq.get(k).add(l.page);
      }
      const minPages = Math.max(3, Math.ceil(pageCount * 0.5));
      for (const l of allLines) {
        // A line carrying money is never boilerplate
        if (freq.get(keyOf(l)).size >= minPages && !l.items.some(it => PURE_MONEY_RX.test(it.str))) l.boiler = true;
      }
    }
    const seenBoiler = new Set();
    for (const l of allLines) {
      if (l.boiler) {
        if (seenBoiler.has(l.text)) continue;
        seenBoiler.add(l.text);
      }
      fullText += l.text + '\n';
    }
    return { allLines, fullText };
  }

  function findHeaderCandidates(allLines) {
    const found = [];
    const seen = new Set();
    for (let i = 0; i < allLines.length; i++) {
      const next = allLines[i + 1];
      // A header continuation line carries words only — never amounts, dates or serial numbers
      const canPair = next && next.page === allLines[i].page && Math.abs(allLines[i].y - next.y) < 22 && next.items.every(it => !/\d/.test(it.str));
      for (const tolFactor of [0.45, 0.15, 0]) {
        const variants = [{ cols: clusterHeaderTokens([allLines[i].items], tolFactor), span: 1 }];
        if (canPair) variants.push({ cols: clusterHeaderTokens([allLines[i].items, next.items], tolFactor), span: 2 });
        for (const v of variants) {
          const map = mapHeaderColumns(v.cols.map(c => c.text));
          const q = headerQuality(map);
          if (q <= 0) continue;
          const sig = v.cols.map(c => `${c.text}@${Math.round(c.x)}`).join('|');
          if (seen.has(sig)) continue;
          seen.add(sig);
          found.push({ idx: i, span: v.span, anchors: v.cols, map, q });
        }
      }
    }
    // Strongest header layouts first; keep a bounded number for scoring
    found.sort((a, b) => b.q - a.q || a.idx - b.idx);
    return found.slice(0, 10);
  }

  // Whole amounts or wrapped amount fragments ("1,50,000.", "00", ".00", "1,02,34,5", "67.89 Cr")
  const NUMERIC_FRAG_RX = /^\(?-?(?:₹|Rs\.?)?\s?(?:[\d,]*[.,][\d.,]*|\d{1,4})\)?(?:\s?(?:cr|dr)\.?)?$/i;

  // First half of a date whose year wrapped onto the next line ("01-Mar-", "01/03/", "01 Mar")
  const DATE_HEAD_RX = /^\d{1,2}[-/. ](?:[A-Za-z]{3,9}|\d{1,2})[-/. ,]*$/;

  // Lines inside the table that carry figures but are not transactions
  // Sections printed after the transaction table — the table ends there (until a header repeats)
  const TABLE_END_RX = /^\s*(abbreviations?\b|account\s+related\s+other\s+information|nominee\s+details|important\s+(messages?|information)\s+for\s+you|\**\s*end\s+of\s+(the\s+)?statement\b)/i;
  const NON_TXN_LINE_RX = /^\s*(brought|carried)\s+forward\b|^\s*(b\/f|c\/f)\b|\b(dr|debit)\.?\s*count\s*:?\s*\d+.*\b(cr|credit)\.?\s*count\b/i;

  const BAND_END_RX = /page\s*total|opening\s*bal(ance)?\s*:|closing\s*bal(ance)?\s*:|withdrawa?ls?\s*:|deposits?\s*:|legends?\s+used|end\s+of\s+statement|statement\s+summary|grand\s+total|^\s*total\b/i;

  // Join fragments of a cell that wrapped onto several lines ("1,50,000." + "00", "05/Nov/20" + "25")
  function smartJoin(a, b) {
    if (!a) return b;
    if (!b) return a;
    if (/[\d.,\/-]$/.test(a) && /^[\d.,]/.test(b)) return a + b;
    return a + ' ' + b;
  }

  // bandMode: every transaction is a tall row whose cells wrap over several physical lines;
  // a new row starts only on a line that carries a full date in a date column.
  // bandMode 'center': the date line sits in the middle of the row and wrapped text is printed both
  // above and below it — each line joins the date line nearest to it.
  function buildMatrixFromHeader(allLines, cand, bandMode = false) {
    const centerMode = bandMode === 'center';
    const parsedLines = [];
    let anchors = cand.anchors;
    const anchorMap = cand.map;
    const headerTextSigs = new Set();
    for (let k = 0; k < cand.span; k++) headerTextSigs.add(allLines[cand.idx + k].text.toLowerCase().replace(/\s+/g, ''));

    const moneyCols = ['debit', 'credit', 'amount', 'balance'].map(f => anchorMap[f]).filter(v => v !== undefined);
    const dateCols = ['date', 'valueDate'].map(f => anchorMap[f]).filter(v => v !== undefined);
    const descCol = anchorMap.description;
    const mid = (a) => (a.x + a.rightX) / 2;

    function nearestAmong(cols, item) {
      const itemL = item.x;
      const itemR = item.x + (item.width || item.str.length * 4);
      const itemM = (itemL + itemR) / 2;
      let best = cols[0];
      let bestD = Infinity;
      for (const c of cols) {
        const a = anchors[c];
        // Right-aligned, centred or left-aligned — take the best fit
        const d = Math.min(Math.abs(itemR - a.rightX), Math.abs(itemM - mid(a)), Math.abs(itemL - a.x));
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      return best;
    }

    function regionByRight(item) {
      const r = item.x + (item.width || item.str.length * 4);
      let col = -1;
      for (let c = 0; c < anchors.length; c++) {
        if (anchors[c].x <= r - 1) col = c;
      }
      // Reject long tokens that start inside an earlier column (e.g. a reference number spilling over)
      if (col > 0 && item.x < anchors[col - 1].x) return -1;
      return col;
    }

    function textColumn(item) {
      const itemL = item.x;
      const itemM = itemL + (item.width || item.str.length * 4) / 2;
      for (let c = 0; c < anchors.length; c++) {
        if (itemM >= anchors[c].x - 2 && itemM <= anchors[c].rightX + 2) return c;
      }
      // Between two headings: split the gap halfway (narration often starts well left of its heading)
      let col = 0;
      for (let c = 1; c < anchors.length; c++) {
        if (itemM > (anchors[c - 1].rightX + anchors[c].x) / 2) col = c;
      }
      return col;
    }

    const matrix = [];
    for (let i = 0; i < cand.idx; i++) matrix.push([allLines[i].text]);
    matrix.push(anchors.map(c => c.text));

    const isRepeatedHeader = (line) => {
      if (headerTextSigs.has(line.text.toLowerCase().replace(/\s+/g, ''))) return true;
      const m = mapHeaderColumns(clusterHeaderTokens([line.items]).map(c => c.text));
      return m.date !== undefined && m.description !== undefined && (m.debit !== undefined || m.credit !== undefined || m.amount !== undefined || m.balance !== undefined);
    };
    // On later pages, everything above the repeated table header is the page masthead
    // (customer address, account details, "(1234)" product codes …) — not transactions.
    // Pages can be printed at different scales — re-read column positions from each page's own header
    const pageAnchors = new Map();
    const mapSig = JSON.stringify(anchorMap);
    for (let i = 0; i < allLines.length; i++) {
      const pg = allLines[i].page;
      if (pg === allLines[cand.idx].page || pageAnchors.has(pg)) continue;
      const nxt = allLines[i + 1];
      const variants = [[allLines[i].items]];
      if (nxt && nxt.page === pg && Math.abs(allLines[i].y - nxt.y) < 22) variants.push([allLines[i].items, nxt.items]);
      search: for (const v of variants) {
        for (const tol of [0.45, 0.15, 0]) {
          const cols = clusterHeaderTokens(v, tol);
          if (cols.length === anchors.length && JSON.stringify(mapHeaderColumns(cols.map(c => c.text))) === mapSig) {
            pageAnchors.set(pg, cols);
            break search;
          }
        }
      }
    }

    const pageTableStart = new Map();
    const headerPage = allLines[cand.idx].page;
    for (let i = cand.idx + cand.span; i < allLines.length; i++) {
      const pg = allLines[i].page;
      if (pg === headerPage || pageTableStart.has(pg)) continue;
      if (isRepeatedHeader(allLines[i])) pageTableStart.set(pg, i);
    }

    let band = null;
    let endedOnPage = null;
    for (let i = cand.idx + cand.span; i < allLines.length; i++) {
      const line = allLines[i];
      if (pageTableStart.has(line.page) && i < pageTableStart.get(line.page)) continue;
      if (TABLE_END_RX.test(line.text)) {
        endedOnPage = line.page;
        band = null;
        continue;
      }
      if (endedOnPage !== null) {
        if (pageTableStart.get(line.page) === i) endedOnPage = null; // a new table starts on this page
        else continue;
      }
      anchors = pageAnchors.get(line.page) || cand.anchors;
      if (line.boiler) continue;
      if (isRepeatedHeader(line)) continue; // repeated header on later pages
      if (isFooterNoise(line.text)) continue;
      if (NON_TXN_LINE_RX.test(line.text)) {
        band = null;
        continue;
      }

      const row = new Array(anchors.length).fill('');
      let lastCol = -1;
      let hasDateCell = false;
      line.items.forEach((item, pos) => {
        const str = item.str.trim();
        let col;
        if (bandMode && /^[-–—]+$/.test(str)) {
          // A lone "-" in the Balance column is the sign of a negative (overdraft / cash-credit)
          // balance whose digits wrapped onto the next line; elsewhere it marks an empty cell.
          if (str === '-' && anchorMap.balance !== undefined && regionByRight(item) === anchorMap.balance && !row[anchorMap.balance]) {
            row[anchorMap.balance] = '-';
            lastCol = anchorMap.balance;
          }
          return;
        }
        if (/^\(?(cr|dr)\.?\)?$/i.test(str) && lastCol !== -1 && moneyCols.includes(lastCol) && row[lastCol] && !/(cr|dr)\.?\)?$/i.test(row[lastCol])) {
          col = lastCol; // Cr / Dr marker printed as a separate glyph run right after an amount
        } else if (/^\(?(cr|dr|c|d|debit|credit)\.?\)?$/i.test(str) && anchorMap.type !== undefined) {
          col = anchorMap.type;
        } else if (moneyCols.length && NUMERIC_FRAG_RX.test(str) && moneyCols.includes(regionByRight(item))) {
          // Numbers are right-aligned: the column whose span (left edge → next column) holds the right edge
          col = regionByRight(item);
        } else if (PURE_MONEY_RX.test(str) && moneyCols.length &&
                   item.x + (item.width || str.length * 4) >= Math.min(...moneyCols.map(c => anchors[c].x)) - 4) {
          // (an amount lying wholly left of every money column is part of the narration, e.g. "Txn Amt. 1,00,000.00")
          col = nearestAmong(moneyCols, item);
        } else if (PURE_DATE_RX.test(str) && dateCols.length && pos < 3 && !bandMode &&
                   (descCol === undefined || item.x < anchors[descCol].x - 2)) {
          // A date token left of the narration column belongs to a date column (dates inside narration don't)
          col = nearestAmong(dateCols, item);
          if (row[col]) col = textColumn(item);
        } else {
          col = textColumn(item);
        }
        if (bandMode) {
          row[col] = smartJoin(row[col], str);
          if (dateCols.includes(col) && (parseDateToISO(str) !== null || DATE_HEAD_RX.test(str))) hasDateCell = true;
        } else {
          row[col] = row[col] ? `${row[col]} ${str}` : str;
        }
        lastCol = col;
      });
      if (!bandMode) {
        matrix.push(row);
        continue;
      }
      if (centerMode) {
        const balMark = !hasDateCell && /^\s*(opening|closing)\s+balance\b/i.test(line.text);
        if (hasDateCell || balMark || !BAND_END_RX.test(line.text)) {
          parsedLines.push({ row, hasDateCell, page: line.page, y: line.y, idx: parsedLines.length,
            standalone: balMark ? (/^\s*opening/i.test(line.text) ? 'open' : 'close') : null });
        }
        continue;
      }
      if (!hasDateCell && BAND_END_RX.test(line.text)) {
        // Page totals / legends / end-of-statement text must not be glued onto the last transaction
        band = null;
        continue;
      }
      if (hasDateCell) {
        band = row;
        matrix.push(band);
      } else if (band) {
        for (let c = 0; c < row.length; c++) {
          if (!row[c]) continue;
          band[c] = smartJoin(band[c], row[c]);
        }
      }
    }
    if (centerMode) {
      const groups = new Map(); // date line → member lines
      const dateLines = parsedLines.filter(p => p.hasDateCell);
      for (const d of dateLines) groups.set(d, [d]);
      // Opening / closing balance lines are rows of their own; text below a closing line is footer
      const marks = parsedLines.filter(p => p.standalone);
      const outsideTable = (p) => marks.some(mk => mk.page === p.page &&
        ((mk.standalone === 'close' && p.y < mk.y) || (mk.standalone === 'open' && p.y > mk.y)));
      for (const p of parsedLines) {
        if (p.hasDateCell || p.standalone || outsideTable(p)) continue;
        let best = null;
        for (const d of dateLines) {
          if (d.page !== p.page) continue;
          if (!best || Math.abs(d.y - p.y) < Math.abs(best.y - p.y)) best = d;
        }
        if (best) groups.get(best).push(p);
      }
      const ordered = [...dateLines, ...marks].sort((a, b) => a.idx - b.idx);
      for (const d of ordered) {
        if (d.standalone) {
          matrix.push(d.row.slice());
          continue;
        }
        const members = groups.get(d).sort((a, b) => b.y - a.y); // top to bottom
        const out = new Array(anchors.length).fill('');
        for (const m of members) {
          for (let c = 0; c < m.row.length; c++) if (m.row[c]) out[c] = smartJoin(out[c], m.row[c]);
        }
        matrix.push(out);
      }
    }
    return matrix;
  }

  function parsePdfTextItemsToMatrix(pagesItems) {
    // pagesItems: array of arrays of { str, x, y, width, h }
    const { allLines, fullText } = buildPdfLines(pagesItems);
    const cands = findHeaderCandidates(allLines);
    if (!cands.length) {
      const res = parseUnstructuredTextLines(fullText);
      return { matrix: res.matrix, rawText: fullText, candidates: [] };
    }
    // Earliest strong header is the default; alternatives are returned for scoring
    const primary = [...cands].sort((a, b) => a.idx - b.idx || b.q - a.q)[0];
    return {
      matrix: buildMatrixFromHeader(allLines, primary),
      rawText: fullText,
      candidates: cands.flatMap(c => [buildMatrixFromHeader(allLines, c), buildMatrixFromHeader(allLines, c, true), buildMatrixFromHeader(allLines, c, 'center')])
    };
  }

  // Quality of a normalized extraction: complete rows + running-balance agreement, minus disagreements
  function scoreNormalization(norm) {
    const txns = (norm && norm.transactions) || [];
    const amtOf = (t) => (t.debitPaise > 0 && t.creditPaise > 0 ? Math.abs(t.creditPaise - t.debitPaise) : (t.debitPaise || t.creditPaise || t.rawAmountPaise || 0));
    const chain = (seq) => {
      let match = 0, miss = 0, missingAmt = 0, prev = null;
      for (const t of seq) {
        if (t.balancePaise === null || t.balancePaise === undefined) continue;
        const amt = amtOf(t);
        if (prev !== null) {
          const d = Math.abs(t.balancePaise - prev);
          if (amt === 0) missingAmt++;
          else if (d === amt) match++;
          else miss++;
        }
        prev = t.balancePaise;
      }
      return { match, miss, missingAmt };
    };
    const f = chain(txns);
    const r = chain([...txns].reverse());
    const best = f.match >= r.match ? f : r;
    let rows = 0;
    for (const t of txns) if (t.date && amtOf(t) > 0) rows++;
    // Balance-verified rows dominate; unverifiable rows only break ties between balance-less readings
    return best.match * 5 + rows - best.miss * 3 - best.missingAmt;
  }

  // Try every plausible reading of a PDF (each header layout + line parser) and keep the best one
  function extractBestFromPdfItems(pagesItems, contextMeta = {}) {
    const candidates = [];
    let rawText = '';
    try {
      const table = parsePdfTextItemsToMatrix(pagesItems);
      rawText = table.rawText || '';
      const matrices = table.candidates && table.candidates.length ? table.candidates : [table.matrix];
      for (const m of matrices) {
        try { candidates.push(normalizeMatrixToTransactions(m, contextMeta)); } catch (_) { /* skip */ }
      }
    } catch (_) { /* fall through */ }
    if (!rawText) rawText = buildPdfLines(pagesItems).fullText;
    try {
      const lineParsed = normalizeMatrixToTransactions(parseUnstructuredTextLines(rawText).matrix, contextMeta);
      lineParsed._lineParser = true;
      candidates.push(lineParsed);
    } catch (_) { /* skip */ }
    if (!candidates.length) {
      return { transactions: [], warnings: ['No text could be read from this PDF.'], openingBalancePaise: null, statedClosingBalancePaise: null, rawText };
    }
    // Among equally good readings, prefer the one that keeps each row's narration
    const noDescCount = (n) => (n.transactions || []).filter(t => !t.description || /No Description/i.test(t.description)).length;
    let best = candidates[0];
    let bestScore = scoreNormalization(best);
    let bestNoDesc = noDescCount(best);
    for (const c of candidates.slice(1)) {
      const s = scoreNormalization(c);
      const nd = noDescCount(c);
      // (the line parser cannot see columns, so it only wins on a strictly better score)
      if (s > bestScore || (s === bestScore && nd < bestNoDesc && !c._lineParser)) {
        best = c;
        bestScore = s;
        bestNoDesc = nd;
      }
    }
    best.rawText = rawText;
    // The table text alone can miss the bank's own name / IFSC (often printed only in a footer);
    // the whole page text, read with narrations excluded, is the better witness
    // — used only when the name found in the table has no full-name / IFSC / website evidence at all
    if (!contextMeta.bankName && rawText && bankStrongHits(rawText, best.bankName) === 0) {
      const fromPage = detectBankName(rawText, contextMeta.fileName || '');
      if (fromPage !== 'Indian Bank Statement' && bankStrongHits(rawText, fromPage) > 0) best.bankName = fromPage;
    }
    return best;
  }

  function splitMoneyFromText(rest) {
    const moneyTokenRx = /\(?-?(?:₹|Rs\.?|INR)?\s?(?:\d{1,3}(?:,\d{2,3})+|\d+)\.\d{2}\)?(?:\s?(?:Cr|Dr|CR|DR)\b\.?)?(?![\d])/g;
    const matches = [...String(rest || '').matchAll(moneyTokenRx)];
    const out = { desc: String(rest || '').trim(), debit: '', credit: '', amount: '', balance: '', count: matches.length, tokens: matches.map(m => m[0].trim()) };
    if (!matches.length) return out;
    const tok = (m) => m[0].trim();
    const isZero = (m) => parseAmountToPaise(tok(m)) === 0;
    const markerAmount = (text) => {
      if (/CR\.?$/i.test(text)) out.credit = text;
      else if (/DR\.?$/i.test(text)) out.debit = text;
      else out.amount = text;
    };

    if (matches.length === 1) {
      markerAmount(tok(matches[0]));
      out.desc = out.desc.slice(0, matches[0].index).trim();
      return out;
    }

    const last = matches[matches.length - 1];
    const prev = matches[matches.length - 2];
    out.balance = tok(last);
    if (matches.length >= 3) {
      const third = matches[matches.length - 3];
      // Explicit Debit / Credit columns (one is often printed as 0.00)
      if (isZero(third) && !isZero(prev)) {
        out.credit = tok(prev);
        out.desc = out.desc.slice(0, third.index).trim();
        return out;
      }
      if (!isZero(third) && isZero(prev)) {
        out.debit = tok(third);
        out.desc = out.desc.slice(0, third.index).trim();
        return out;
      }
      // Otherwise the third-last token is usually part of the narration — keep amount + balance only
    }
    markerAmount(tok(prev));
    out.desc = out.desc.slice(0, prev.index).trim();
    return out;
  }

  // Pick which money tokens on each line are the amount and the running balance by checking
  // that |balance - previous balance| === amount. Works in either statement order.
  function chainSolveRows(rows) {
    const toPaise = (t) => parseBalanceWithDrCr(t);
    const solve = (seq, apply) => {
      let prev = null;
      let matches = 0;
      for (const r of seq) {
        const toks = r._tokens || [];
        let chosen = null;
        if (prev !== null && toks.length >= 2) {
          for (const bi of [toks.length - 1, toks.length - 2, toks.length - 3]) {
            if (bi < 1) continue;
            const bal = toPaise(toks[bi]);
            if (bal === null) continue;
            for (let ai = bi - 1; ai >= 0 && !chosen; ai--) {
              const amt = parseAmountToPaise(toks[ai]);
              if (amt && Math.abs(amt) === Math.abs(bal - prev)) chosen = { bal, balTok: toks[bi], amtTok: toks[ai] };
            }
            if (chosen) break;
          }
        }
        if (chosen) {
          matches++;
          if (apply) {
            r[2] = ''; r[3] = ''; r[5] = '';
            if (/CR\.?$/i.test(chosen.amtTok)) r[3] = chosen.amtTok;
            else if (/DR\.?$/i.test(chosen.amtTok)) r[2] = chosen.amtTok;
            else r[5] = chosen.amtTok;
            r[4] = chosen.balTok;
          }
          prev = chosen.bal;
        } else {
          const b = r[4] ? toPaise(r[4]) : null;
          if (b !== null) prev = b;
        }
      }
      return matches;
    };
    const fwd = solve(rows, false);
    const rev = solve([...rows].reverse(), false);
    if (fwd === 0 && rev === 0) return;
    if (fwd >= rev) solve(rows, true);
    else solve([...rows].reverse(), true);
  }

  function parseUnstructuredTextLines(text) {
    const lines = String(text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const matrix = [['Date', 'Description', 'Debit', 'Credit', 'Balance', 'Amount']];
    const dateStartRx = /^(?:\d{1,4}\s+)?(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[\s./-]?[A-Za-z]{3,9}[\s.,/-]+\d{2,4})\b\s*(.*)$/;

    let currentRow = null;
    const preHeaderLines = [];
    let started = false;
    const dateAnywhereRx = /^(?:\S+\s+){1,2}?(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[\s./-]?[A-Za-z]{3,9}[\s.,/-]+\d{2,4})\b\s*(.*)$/;
    const rowHasMoney = (r) => Boolean(r && (r[2] || r[3] || r[4] || r[5]));
    const mkRow = (date, sp) => {
      const r = [date, sp.desc, sp.debit, sp.credit, sp.balance, sp.amount];
      r._tokens = sp.tokens;
      return r;
    };
    const dataRows = [];

    for (const line of lines) {
      if (/^page\s+\d+/i.test(line) || isFooterNoise(line)) continue;
      let dm = line.match(dateStartRx);
      if (!(dm && parseDateToISO(dm[1]) !== null)) {
        // Date that is not the first column (e.g. "TXN12345  01/04/2024  ...") — only when the line also carries amounts
        const dm2 = line.match(dateAnywhereRx);
        dm = dm2 && parseDateToISO(dm2[1]) !== null && /\d\.\d{2}\b/.test(dm2[2] || '') ? dm2 : null;
      }
      if (dm) {
        started = true;
        if (currentRow) matrix.push(currentRow);
        const dateStr = dm[1];
        let rest = dm[2] || '';
        // Drop a leading value-date column
        const vd = rest.match(/^(\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}|\d{1,2}[\s./-]?[A-Za-z]{3,9}[\s.,/-]+\d{2,4})\s+(.*)$/);
        if (vd && parseDateToISO(vd[1]) !== null) rest = vd[2];
        const sp = splitMoneyFromText(rest);
        currentRow = mkRow(dateStr, sp);
        dataRows.push(currentRow);
      } else if (!started) {
        preHeaderLines.push([line]);
      } else if (currentRow) {
        if (/^(opening|closing)\s*balance/i.test(line)) {
          const sp = splitMoneyFromText(line);
          matrix.push(['', line, '', '', sp.balance || sp.amount || sp.credit || sp.debit, '']);
          continue;
        }
        if (/^(date|txn|particulars|narration|s\.?\s?no)/i.test(line)) continue;
        const sp = splitMoneyFromText(line);
        if (sp.count > 0 && !rowHasMoney(currentRow)) {
          // Amounts printed on the line below the date / narration
          currentRow[1] = `${currentRow[1]} ${sp.desc}`.trim();
          currentRow[2] = sp.debit; currentRow[3] = sp.credit; currentRow[4] = sp.balance; currentRow[5] = sp.amount;
          currentRow._tokens = sp.tokens;
        } else if (sp.count >= 2 && rowHasMoney(currentRow)) {
          // Another transaction on the same date (date printed once per day)
          matrix.push(currentRow);
          currentRow = mkRow(currentRow[0], sp);
          dataRows.push(currentRow);
        } else {
          currentRow[1] = `${currentRow[1]} ${line}`.trim();
        }
      }
    }
    if (currentRow) matrix.push(currentRow);

    chainSolveRows(dataRows);

    return {
      matrix: [...preHeaderLines, ...matrix],
      rawText: text
    };
  }

  /* ==========================================================================
     6. CONFIGURABLE CLASSIFICATION RULES (ACH, RETURN, ECS, SELF, REPEATED)
     ========================================================================== */
  const DEFAULT_RULES = {
    achKeywords: ['ACH', 'NACH', 'ACH-DR', 'ACH-CR', 'ACH DEBIT', 'ACH CREDIT', 'NACH-DR', 'NACH-CR', 'APBS'],
    ecsKeywords: ['ECS', 'ECH', 'ELECTRONIC CLEARING', 'ECS-DR', 'ECS-CR', 'ECS/'],
    returnKeywords: [
      'ACH RETURN', 'ACH RTN', 'NACH RETURN', 'NACH RTN', 'ECS RETURN', 'ECS RTN',
      'ECH RETURN', 'ECH RTN', 'CHEQUE RETURN', 'CHQ RETURN', 'CHQ RTN', 'CHQ BOUNCE',
      'CHEQUE BOUNCE', 'RETURN CHARGE', 'RTN CHG', 'RTN CHARGE', 'BOUNCE CHARGE',
      'INSUFFICIENT FUNDS', 'FUNDS INSUFFICIENT', 'DISHONOUR', 'DISHONOR',
      'MANDATE REJECT', 'I/W RETURN', 'O/W RETURN', 'CLG RETURN', 'CLEARING RETURN'
    ],
    returnExclusions: [
      'REFUND', 'CASHBACK', 'AMAZON', 'FLIPKART', 'MYNTRA', 'MEESHO', 'AJIO',
      'SWIGGY', 'ZOMATO', 'TAX RETURN', 'ITR', 'MERCHANT RETURN', 'ORDER RETURN'
    ],
    selfConfirmedKeywords: [
      'SELF TRANSFER', 'TRF TO SELF', 'TRF FROM SELF', 'OWN ACCOUNT', 'OWN A/C',
      'SAME CUSTOMER', 'SELF TRF', 'SELF-TRANSFER', 'TO SELF', 'FROM SELF'
    ],
    selfProbableKeywords: [
      'SELF', 'AUTOSWEEP', 'AUTO SWEEP', 'SWEEP TRF', 'MOD TRF', 'FD BOOKING',
      'RD INSTALMENT', 'LINKED A/C', 'INTERNAL TRF'
    ]
  };

  function classifyCategory(desc, direction) {
    const d = String(desc || '').toUpperCase();
    if (d.includes('SALARY') || d.includes('PAYROLL')) return 'Salary';
    if (d.includes('DIVIDEND') || d.includes('INTEREST CR')) return 'Investments';
    if (d.includes('REFUND') || d.includes('CASHBACK')) return 'Other Credits';
    if (d.includes('RENT') || d.includes('FLATS')) return 'Rent';
    if (d.includes('EMI') || d.includes('LOAN') || d.includes('BAJAJ') || d.includes('HOME LOAN')) return 'Loan EMI';
    if (d.includes('NETFLIX') || d.includes('SPOTIFY') || d.includes('PRIME') || d.includes('HOTSTAR') || d.includes('YOUTUBE')) return 'Subscriptions';
    if (d.includes('GROCER') || d.includes('BLINKIT') || d.includes('ZEPTO') || d.includes('D-MART') || d.includes('INSTAMART') || d.includes('BASKET')) return 'Groceries';
    if (d.includes('SWIGGY') || d.includes('ZOMATO') || d.includes('STARBUCKS') || d.includes('FOOD') || d.includes('DINING')) return 'Food & Dining';
    if (d.includes('PETROL') || d.includes('SHELL') || d.includes('IOCL') || d.includes('FUEL') || d.includes('HP ')) return 'Fuel';
    if (d.includes('ELECTRIC') || d.includes('BESCOM') || d.includes('AIRTEL') || d.includes('BILL') || d.includes('BROADBAND')) return 'Utilities';
    if (d.includes('AMAZON') || d.includes('FLIPKART') || d.includes('MYNTRA') || d.includes('SHOPPING')) return 'Shopping';
    if (d.includes('ZERODHA') || d.includes('MUTUAL FUND') || d.includes('SIP') || d.includes('GROWW')) return 'Investments';
    if (d.includes('PHARMACY') || d.includes('HOSPITAL') || d.includes('HEALTH') || d.includes('APOLLO') || d.includes('1MG') || d.includes('GYM')) return 'Healthcare';
    if (d.includes('UBER') || d.includes('OLA') || d.includes('METRO') || d.includes('FLIGHT')) return 'Transport';
    if (d.includes('INSURANCE') || d.includes('LIC') || d.includes('HDFC ERGO')) return 'Insurance';
    if (d.includes('ATM') || d.includes('CASH WITHDRAWAL')) return 'ATM Withdrawals';
    if (d.includes('CHARGES') || d.includes('FEE') || d.includes('CHG')) return 'Bank Charges';
    return direction === 'credit' ? 'Other Credits' : 'Other Expenses';
  }

  function matchesKeywordBoundary(upperText, keyword) {
    const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Word-ish boundary for short tokens like ACH, ECS, ECH, SELF
    const rx = keyword.length <= 4 ? new RegExp(`(?:^|[^A-Z0-9])${escaped}(?:$|[^A-Z0-9])`) : new RegExp(escaped);
    return rx.test(upperText);
  }

  function detectReturnTransaction(txn, rules = DEFAULT_RULES) {
    const d = String(txn.description || '').toUpperCase();
    const hasExplicitReturnKeyword = rules.returnKeywords.some(k => d.includes(k));
    const hasExclusion = rules.returnExclusions.some(ex => d.includes(ex));

    // Avoid classifying merchant refunds (e.g. "REFUND/AMAZON PAY RETURN CREDIT") as bank bounce returns
    if (!hasExplicitReturnKeyword) {
      if (d.includes('RETURN') && !hasExclusion) {
        // Only classify bare "RETURN" when accompanied by banking instrument terms
        if (/\b(CHQ|CHEQUE|ACH|NACH|ECS|ECH|CLG|CLEARING|MANDATE|BOUNCE|REJECT)\b/.test(d)) {
          return classifyReturnType(d);
        }
      }
      return null;
    }

    if (hasExclusion && !/\b(BOUNCE|INSUFFICIENT|DISHONOUR|DISHONOR|RTN CHG|RETURN CHARGE)\b/.test(d)) {
      return null;
    }

    return classifyReturnType(d);
  }

  function classifyReturnType(upperDesc) {
    if (upperDesc.includes('ACH') || upperDesc.includes('NACH')) return 'ACH / NACH Return';
    if (upperDesc.includes('ECS') || upperDesc.includes('ECH')) return 'ECS / ECH Return';
    if (upperDesc.includes('CHEQUE') || upperDesc.includes('CHQ') || upperDesc.includes('CLG') || upperDesc.includes('I/W') || upperDesc.includes('O/W')) return 'Cheque Return';
    if (upperDesc.includes('CHG') || upperDesc.includes('CHARGE') || upperDesc.includes('FEE')) return 'Return Charges';
    return 'Bank Return';
  }

  function normalizeNarrationForRepeat(desc) {
    return String(desc || '')
      .toUpperCase()
      .replace(/\b(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|SEPT|OCT|NOV|DEC)[A-Z]*\b/g, '')
      .replace(/\b20\d{2}\b/g, '')
      .replace(/[\/\-_#]+/g, ' ')
      .replace(/\b\d{4,}\b/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /* ==========================================================================
     7. CENTRAL CALCULATION ENGINE
     ========================================================================== */
  function txnAbsAmount(t) {
    if (t.debitPaise > 0 && t.creditPaise > 0) return Math.abs(t.creditPaise - t.debitPaise);
    return t.debitPaise || t.creditPaise || t.rawAmountPaise || 0;
  }

  function balanceChainScore(seq) {
    let score = 0;
    let prev = null;
    for (const t of seq) {
      if (t.balancePaise === null || t.balancePaise === undefined) continue;
      if (prev !== null) {
        const amt = txnAbsAmount(t);
        const d = t.balancePaise - prev;
        if (amt > 0 && Math.abs(d) === amt) {
          // Signed agreement scores higher than magnitude-only agreement
          const signed = (t.creditPaise > 0 && t.debitPaise === 0 && d > 0) || (t.debitPaise > 0 && t.creditPaise === 0 && d < 0);
          score += signed ? 2 : 1;
        }
      }
      prev = t.balancePaise;
    }
    return score;
  }

  const CREDIT_HINT_RX = /\b(CR|CREDIT|CREDITED|DEPOSIT|SALARY|SAL|REFUND|REVERSAL|REV|INTEREST|INT\.?\s*PD|CASHBACK|DIVIDEND|BY\s+TRANSFER|BY\s+CASH|BY\s+CLG|NEFT\s*CR|IMPS\s*CR|UPI\s*CR|RTGS\s*CR|INWARD)\b/i;

  function setDirection(t, signedPaise) {
    if (signedPaise >= 0) {
      t.creditPaise = signedPaise;
      t.debitPaise = 0;
    } else {
      t.debitPaise = -signedPaise;
      t.creditPaise = 0;
    }
    t.rawAmountPaise = null;
  }

  // Banks sometimes print a day's entries in a different order from the one they were posted in,
  // so the printed balances jump around. Re-order rows (within the same date window) so that every
  // balance follows from the one before it. Only rows whose direction is known take part.
  function reorderByBalanceChain(seq) {
    const known = (t) => !t.userEdited && t.balancePaise !== null && t.balancePaise !== undefined && t.rawAmountPaise === null && (t.debitPaise > 0) !== (t.creditPaise > 0);
    let moved = 0;
    let prev = null;
    for (let i = 0; i < seq.length; i++) {
      const t = seq[i];
      if (t.balancePaise === null || t.balancePaise === undefined) { prev = null; continue; }
      // (a row whose balance moved by its amount the other way is a Dr/Cr problem, not an order problem)
      if (prev !== null && known(t) && Math.abs(t.balancePaise - prev) !== t.creditPaise + t.debitPaise) {
        for (let j = i + 1; j < Math.min(seq.length, i + 8); j++) {
          const c = seq[j];
          if (!known(c) || (c.date && t.date && Math.abs(Date.parse(c.date) - Date.parse(t.date)) > 3 * 864e5)) continue;
          if (c.balancePaise === prev + c.creditPaise - c.debitPaise) {
            seq.splice(j, 1);
            seq.splice(i, 0, c);
            moved++;
            break;
          }
        }
      }
      prev = seq[i].balancePaise;
    }
    return moved;
  }

  function repairWithBalanceChain(seq, openingPaise) {
    const res = { swapped: 0, inferred: 0, guessed: 0, columnsInverted: false };
    let prev = openingPaise;
    let firstBalanceRow = true;
    let agree = 0;
    let disagree = 0;
    const verified = new Set();
    const hasBal = (x) => x.balancePaise !== null && x.balancePaise !== undefined;
    for (let i = 0; i < seq.length; i++) {
      const t = seq[i];
      // A zero-value entry (e.g. cheque return advice) sometimes prints "0.00" in the Balance column.
      // If the next row carries on from the previous balance, that figure is not a balance.
      if (hasBal(t) && !t.userEdited && prev !== null && t.balancePaise !== prev && !t.debitPaise && !t.creditPaise && !t.rawAmountPaise) {
        const nx = seq.slice(i + 1).find(hasBal);
        if (nx) {
          const amt = Math.max(nx.debitPaise, nx.creditPaise, nx.rawAmountPaise || 0, Math.abs(nx.creditPaise - nx.debitPaise));
          if (amt > 0 && Math.abs(nx.balancePaise - prev) === amt) {
            t.balancePaise = null;
            continue;
          }
        }
      }
      if (t.balancePaise === null || t.balancePaise === undefined) {
        if (prev !== null && t.rawAmountPaise === null) prev += t.creditPaise - t.debitPaise;
        else prev = null;
        continue;
      }
      if (prev !== null) {
        const d = t.balancePaise - prev;
        const net = t.creditPaise - t.debitPaise;
        verified.add(t);
        // Learn how this PDF's Debit / Credit columns really behave
        if (t.rawAmountPaise === null && d !== 0 && (t.debitPaise > 0) !== (t.creditPaise > 0)) {
          if (d === net) agree++;
          else if (d === -net) disagree++;
        }
        if ((d !== net || t.rawAmountPaise !== null) && !t.userEdited) { // a row the user corrected is kept as entered
          const candidates = [t.debitPaise, t.creditPaise, t.rawAmountPaise || 0].filter(a => a > 0);
          if (candidates.some(a => a === Math.abs(d)) && d !== 0) {
            if (t.rawAmountPaise === null) res.swapped++;
            setDirection(t, d);
          } else if ((candidates.length === 0 || t.lowConfidenceAmount) && d !== 0) {
            setDirection(t, d);
            res.inferred++;
          } else if (firstBalanceRow && openingPaise !== null) {
            // Header opening balance did not chain into the first row — ignore it, keep row as parsed
          }
        }
      }
      firstBalanceRow = false;
      prev = t.balancePaise;
    }

    // Columns labelled the wrong way round (balance rises on "Withdrawal" rows): apply the
    // learnt meaning to rows the balance chain could not verify (e.g. the very first row)
    if ((disagree >= 2 && agree === 0) || (disagree >= 3 && disagree > agree * 3)) {
      res.columnsInverted = true;
      for (const t of seq) {
        if (verified.has(t) || t.rawAmountPaise !== null) continue;
        if ((t.debitPaise > 0) !== (t.creditPaise > 0)) {
          const dr = t.debitPaise;
          t.debitPaise = t.creditPaise;
          t.creditPaise = dr;
          res.swapped++;
        }
      }
    }

    // Rows whose direction is still unknown (no balance chain available)
    for (const t of seq) {
      if (t.rawAmountPaise !== null && t.rawAmountPaise > 0) {
        setDirection(t, CREDIT_HINT_RX.test(String(t.description || '')) ? t.rawAmountPaise : -t.rawAmountPaise);
        res.guessed++;
      }
    }
    return res;
  }

  /* --------------------------------------------------------------------------
     BANK-STATED FIGURES: the totals a bank prints on its own statement
     (summary blocks, page totals, opening / closing lines) — used as an
     independent check of the analysis
     -------------------------------------------------------------------------- */
  const STATED_AMT = String.raw`(-?\(?(?:₹|Rs\.?|INR)?\s?\d[\d,]*\.\d{2}\)?(?:\s?(?:Cr|Dr)\b\.?)?)`;
  const STATED_RULES = [
    { key: 'opening', strong: true, rx: /\bopening\s*bal(?:ance)?\b(?:\s*(?:as\s*on|on)\s*[\w\/.-]+)?\s*[:\-]?\s*/i },
    { key: 'opening', strong: false, rx: /\b(?:balance\s*b\/f|brought\s*forward|balance\s*brought\s*forward)\s*[:\-]?\s*/i },
    { key: 'closing', strong: true, rx: /\bclosing\s*bal(?:ance)?\b(?:\s*(?:as\s*on|on)\s*[\w\/.-]+)?\s*[:\-]?\s*/i },
    { key: 'closing', strong: false, rx: /\b(?:cleared\s*balance|available\s*balance|effective\s*available(?:\s*balance)?|balance\s*c\/f|carried\s*forward)\s*[:\-]?\s*(?:₹\s*)?/i },
    { key: 'totalDebit', strong: true, rx: /\b(?:total\s+(?:debits?|withdrawa?ls?|dr\.?)(?:\s*amount)?|withdrawa?ls?\s*:|debits?\s*:)\s*[:\-]?\s*/i },
    { key: 'totalCredit', strong: true, rx: /\b(?:total\s+(?:credits?|deposits?|cr\.?)(?:\s*amount)?|deposits?\s*:|credits?\s*:)\s*[:\-]?\s*/i }
  ];
  const STATED_TABLE_LABELS = [
    { key: 'opening', rx: /opening\s*bal(?:ance)?/i },
    { key: 'debitCount', rx: /\b(?:dr|debit)\.?\s*count/i },
    { key: 'creditCount', rx: /\b(?:cr|credit)\.?\s*count/i },
    { key: 'totalDebit', rx: /\b(?:total\s*)?(?:debits|withdrawals)\b/i },
    { key: 'totalCredit', rx: /\b(?:total\s*)?(?:credits|deposits)\b/i },
    { key: 'closing', rx: /closing\s*bal(?:ance)?/i }
  ];

  function extractBankStatedFigures(rawText) {
    const found = { opening: [], closing: [], totalDebit: [], totalCredit: [], debitCount: [], creditCount: [] };
    const lines = String(rawText || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const startsWithDate = (l) => /^\d{1,2}[-\/. ](?:\d{1,2}|[A-Za-z]{3,9})[-\/. ]\d{2,4}\b/.test(l) || /^\d{4}-\d{2}-\d{2}\b/.test(l);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (startsWithDate(line)) continue; // transaction rows are not summaries
      // Summary table: a line of labels followed by a line of the same number of figures
      const labels = STATED_TABLE_LABELS.map(L => ({ key: L.key, m: L.rx.exec(line) })).filter(x => x.m);
      if (labels.length >= 3 && lines[i + 1]) {
        const vals = lines[i + 1].split(/\s+/).filter(t => /^-?[\d,]+(?:\.\d{1,2})?(?:Cr|Dr)?$/i.test(t));
        if (vals.length === labels.length && vals.length === lines[i + 1].split(/\s+/).length) {
          labels.sort((a, b) => a.m.index - b.m.index).forEach((L, k) => {
            const isCount = /Count$/.test(L.key);
            const v = isCount ? (/^\d+$/.test(vals[k]) ? Number(vals[k]) : null) : parseBalanceWithDrCr(vals[k]);
            if (v !== null) found[L.key].push({ value: v, strong: true });
          });
          i++;
          continue;
        }
      }
      for (const rule of STATED_RULES) {
        const rx = new RegExp(rule.rx.source + STATED_AMT, 'ig');
        let m;
        while ((m = rx.exec(line)) !== null) {
          const v = parseBalanceWithDrCr(m[1]);
          if (v !== null) found[rule.key].push({ value: v, strong: rule.strong });
        }
      }
      let m;
      const dcRx = /\b(?:dr|debit)\.?\s*count\s*[:\-]?\s*(\d+)/ig;
      while ((m = dcRx.exec(line)) !== null) found.debitCount.push({ value: Number(m[1]), strong: true });
      const ccRx = /\b(?:cr|credit)\.?\s*count\s*[:\-]?\s*(\d+)/ig;
      while ((m = ccRx.exec(line)) !== null) found.creditCount.push({ value: Number(m[1]), strong: true });
    }
    return found;
  }

  // Compare our figures with what the bank printed. A field "matches" when any printed figure equals
  // ours; it "differs" only when the bank printed exactly one unambiguous figure and ours is different.
  function compareWithBankStated(stated, ours) {
    const FIELDS = [
      { key: 'opening', label: 'Opening Balance', money: true, signFree: true },
      { key: 'closing', label: 'Closing Balance', money: true, signFree: true },
      { key: 'totalDebit', label: 'Total Debits', money: true },
      { key: 'totalCredit', label: 'Total Credits', money: true },
      { key: 'debitCount', label: 'Debit Count', money: false },
      { key: 'creditCount', label: 'Credit Count', money: false }
    ];
    const fields = [];
    for (const f of FIELDS) {
      const cands = (stated && stated[f.key]) || [];
      const our = ours[f.key];
      if (!cands.length || our === null || our === undefined) continue;
      const eq = (v) => v === our || (f.signFree && Math.abs(v) === Math.abs(our));
      const hit = cands.find(c => eq(c.value));
      if (hit) {
        fields.push({ key: f.key, label: f.label, money: f.money, ours: our, bank: hit.value, status: 'match' });
        continue;
      }
      const strongVals = [...new Set(cands.filter(c => c.strong).map(c => c.value))];
      if (strongVals.length === 1) {
        fields.push({ key: f.key, label: f.label, money: f.money, ours: our, bank: strongVals[0], status: 'differs' });
      }
    }
    const status = fields.some(f => f.status === 'differs') ? 'differs' : fields.length ? 'match' : 'none';
    return { status, fields };
  }

  function analyzeTransactions(rawInput, options = {}) {
    const rules = Object.assign({}, DEFAULT_RULES, options.rules || {});
    let normalized;

    if (Array.isArray(rawInput)) {
      // Check if array of normalized objects or raw CSV objects
      if (rawInput.length > 0 && typeof rawInput[0].debitPaise === 'number') {
        normalized = {
          transactions: rawInput,
          warnings: options.warnings || [],
          bankName: options.bankName || 'Indian Bank Statement',
          maskedAccount: options.maskedAccount || null,
          holderName: options.holderName || null,
          openingBalancePaise: options.openingBalancePaise ?? null,
          statedClosingBalancePaise: options.statedClosingBalancePaise ?? null,
          rawText: options.rawText || ''
        };
      } else {
        normalized = normalizeObjectRows(rawInput, options);
      }
    } else if (rawInput && Array.isArray(rawInput.transactions)) {
      normalized = rawInput;
    } else {
      throw new Error('Invalid statement input passed to calculation engine.');
    }

    const warnings = [...(normalized.warnings || [])];
    const txns = normalized.transactions.map((t, idx) => ({
      ...t,
      rawAmountPaise: t.rawAmountPaise ?? null,
      originalIndex: idx
    }));

    // Detect duplicate rows (identical date + normalized desc + debit + credit + balance)
    const seenKeys = new Map();

    const duplicateRows = [];
    const deduped = [];
    for (const t of txns) {
      const key = `${t.date || ''}|${String(t.description || '').trim()}|${t.debitPaise}|${t.creditPaise}|${t.balancePaise ?? ''}`;
      // Same date, narration, amount and running balance = the same entry printed twice
      // (e.g. overlapping days when several statements are merged into one PDF)
      const isDup = seenKeys.has(key);
      if (isDup && t.date && (t.debitPaise > 0 || t.creditPaise > 0)) {
        duplicateRows.push({ row: t.sourceRowIndex || t.originalIndex + 1, date: t.date, description: t.description });
        if (options.deduplicateExact !== false) {
          continue;
        }
      }
      seenKeys.set(key, true);
      deduped.push(t);
    }
    if (duplicateRows.length > 0) {
      warnings.push(`Detected ${duplicateRows.length} exact duplicate row(s) (excluded from totals to prevent double-counting).`);
    }

    // Sort chronologically (stably preserving original order within same date)
    // Note: If source statement was reverse-chronological (newest first), flip intra-day order so earlier txns precede later ones!
    const validDated = deduped.filter(t => t.date);
    let isReverseChrono = false;
    if (validDated.length >= 2) {
      let descSteps = 0, ascSteps = 0;
      for (let i = 1; i < validDated.length; i++) {
        if (validDated[i].date < validDated[i - 1].date) descSteps++;
        else if (validDated[i].date > validDated[i - 1].date) ascSteps++;
      }
      isReverseChrono = descSteps > ascSteps;
    }
    // Running-balance chain is the most reliable ordering signal (works even when all rows share a date)
    const fwdScore = balanceChainScore(deduped);
    const revScore = balanceChainScore([...deduped].reverse());
    if (fwdScore !== revScore && (fwdScore + revScore) >= 2) {
      isReverseChrono = revScore > fwdScore;
    }

    // When the running balance chains through the rows in statement order, that order is the truth —
    // banks print rows by posting time, which is not always date order (value-dated / back-dated entries).
    const balRows = deduped.filter(t => t.balancePaise !== null && t.balancePaise !== undefined).length;
    const chainFollowsStatement = balRows >= 3 && Math.max(fwdScore, revScore) >= 1.2 * (balRows - 1);
    const chronoTxns = chainFollowsStatement
      ? (isReverseChrono ? [...deduped].reverse() : [...deduped])
      : [...deduped].sort((a, b) => {
      if (a.date && b.date) {
        if (a.date < b.date) return -1;
        if (a.date > b.date) return 1;
      } else if (a.date && !b.date) return -1;
      else if (!a.date && b.date) return 1;
      return isReverseChrono ? b.originalIndex - a.originalIndex : a.originalIndex - b.originalIndex;
    });

    // Use the running balance column to verify / repair Dr-Cr direction and recover missing amounts
    reorderByBalanceChain(chronoTxns);
    const repair = repairWithBalanceChain(chronoTxns, normalized.openingBalancePaise ?? null);
    if (repair.columnsInverted) {
      warnings.push('The Withdrawal / Deposit columns in this file move the running balance the opposite way to their labels — Debit / Credit have been taken from the balance movement.');
    } else if (repair.swapped > 0) {
      warnings.push(`Auto-corrected Debit/Credit direction for ${repair.swapped} transaction(s) using the running balance.`);
    }
    if (repair.inferred > 0) {
      warnings.push(`Recovered ${repair.inferred} transaction amount(s) from the running balance difference.`);
    }
    if (repair.guessed > 0) {
      warnings.push(`${repair.guessed} transaction(s) had no Dr/Cr marker and no balance to verify — direction inferred from narration.`);
    }
    for (const t of chronoTxns) {
      t.direction = directionOf(t.debitPaise, t.creditPaise);
      if (!t.category) t.category = classifyCategory(t.description, t.direction);
    }

    // Opening balance: trust the header value only when it chains correctly into the first transaction
    let openingBalancePaise = null;
    let openingSource = 'unavailable';
    const headerOpening = normalized.openingBalancePaise ?? null;
    const firstBalIdx = chronoTxns.findIndex(t => t.balancePaise !== null);
    let derivedOpening = null;
    if (firstBalIdx !== -1) {
      let net = 0;
      for (let k = 0; k <= firstBalIdx; k++) net += chronoTxns[k].creditPaise - chronoTxns[k].debitPaise;
      derivedOpening = chronoTxns[firstBalIdx].balancePaise - net;
    }
    if (headerOpening !== null && (derivedOpening === null || headerOpening === derivedOpening)) {
      openingBalancePaise = headerOpening;
      openingSource = 'statement_header';
    } else if (derivedOpening !== null) {
      openingBalancePaise = derivedOpening;
      openingSource = 'derived_from_first_txn';
    } else if (headerOpening !== null) {
      openingBalancePaise = headerOpening;
      openingSource = 'statement_header';
    }

    // Core counters & aggregators (in exact integer paise)
    let totalCreditPaise = 0;
    let totalDebitPaise = 0;
    let creditCount = 0;
    let debitCount = 0;
    let otherCount = 0;

    let minBalance = null; // { paise, date, description }
    let maxBalance = null; // { paise, date, description }

    const monthlyMap = new Map();
    const categoryTotalsPaise = {};

    // A. ACH
    const achTxns = [];
    let achDebitPaise = 0;
    let achCreditPaise = 0;
    const achReturnTxns = [];

    // B. Return Analysis
    const returnTxns = [];
    let returnTotalPaise = 0;

    // D. ECH / ECS
    const ecsTxns = [];
    let ecsDebitPaise = 0;
    let ecsCreditPaise = 0;

    // E. Self Transactions
    const selfConfirmed = [];
    const selfProbable = [];
    const holderTokens = (normalized.holderName || '')
      .toUpperCase()
      .split(/\s+/)
      .filter(w => w.length >= 3 && !['MR', 'MRS', 'MS', 'SHRI', 'SMT', 'PVT', 'LTD'].includes(w));

    // Step-by-step balance continuity check
    const continuityMismatches = [];
    let prevBal = openingBalancePaise;

    for (let i = 0; i < chronoTxns.length; i++) {
      const t = chronoTxns[i];
      const upperDesc = String(t.description || '').toUpperCase();

      if (t.creditPaise > 0) {
        totalCreditPaise += t.creditPaise;
        creditCount++;
      }
      if (t.debitPaise > 0) {
        totalDebitPaise += t.debitPaise;
        debitCount++;
        categoryTotalsPaise[t.category] = (categoryTotalsPaise[t.category] || 0) + t.debitPaise;
      }
      if (t.debitPaise === 0 && t.creditPaise === 0) {
        otherCount++;
      }

      // Balance Min/Max & Continuity
      if (t.balancePaise !== null) {
        if (!minBalance || t.balancePaise < minBalance.paise) {
          minBalance = { paise: t.balancePaise, date: t.date, description: t.description };
        }
        if (!maxBalance || t.balancePaise > maxBalance.paise) {
          maxBalance = { paise: t.balancePaise, date: t.date, description: t.description };
        }
        if (prevBal !== null && (t.creditPaise > 0 || t.debitPaise > 0)) {
          const expectedStep = prevBal + t.creditPaise - t.debitPaise;
          if (expectedStep !== t.balancePaise) {
            continuityMismatches.push({
              index: i,
              date: t.date,
              description: t.description,
              expectedPaise: expectedStep,
              actualPaise: t.balancePaise,
              diffPaise: expectedStep - t.balancePaise
            });
          }
        }
        prevBal = t.balancePaise;
      }

      // Monthly Aggregation
      if (t.date) {
        const monthKey = t.date.slice(0, 7);
        if (!monthlyMap.has(monthKey)) {
          monthlyMap.set(monthKey, {
            month: monthKey,
            creditPaise: 0,
            debitPaise: 0,
            creditCount: 0,
            debitCount: 0,
            txnCount: 0,
            closingBalancePaise: null
          });
        }
        const m = monthlyMap.get(monthKey);
        m.creditPaise += t.creditPaise;
        m.debitPaise += t.debitPaise;
        if (t.creditPaise > 0) m.creditCount++;
        if (t.debitPaise > 0) m.debitCount++;
        m.txnCount++;
        if (t.balancePaise !== null) m.closingBalancePaise = t.balancePaise;
      }

      // B. Return Detection
      const returnType = detectReturnTransaction(t, rules);
      if (returnType) {
        const amt = t.debitPaise > 0 ? t.debitPaise : t.creditPaise;
        returnTotalPaise += amt;
        returnTxns.push({ ...t, returnType, amountPaise: amt });
      }

      // A. ACH / NACH Detection
      if (rules.achKeywords.some(k => matchesKeywordBoundary(upperDesc, k))) {
        achDebitPaise += t.debitPaise;
        achCreditPaise += t.creditPaise;
        achTxns.push(t);
        if (returnType && returnType.includes('ACH')) {
          achReturnTxns.push({ ...t, returnType });
        }
      }

      // D. ECH / ECS Detection
      if (rules.ecsKeywords.some(k => matchesKeywordBoundary(upperDesc, k))) {
        ecsDebitPaise += t.debitPaise;
        ecsCreditPaise += t.creditPaise;
        ecsTxns.push(t);
      }

      // E. Self Transaction Detection
      if (rules.selfConfirmedKeywords.some(k => upperDesc.includes(k))) {
        selfConfirmed.push({ ...t, matchConfidence: 'confirmed', reason: 'Explicit self-transfer narration' });
      } else if (holderTokens.length >= 2 && holderTokens.every(tok => upperDesc.includes(tok)) && /\b(NEFT|IMPS|RTGS|UPI|TRF|TRANSFER|TPT)\b/.test(upperDesc)) {
        selfConfirmed.push({ ...t, matchConfidence: 'confirmed', reason: `Matches account holder name (${normalized.holderName})` });
      } else if (rules.selfProbableKeywords.some(k => matchesKeywordBoundary(upperDesc, k))) {
        selfProbable.push({ ...t, matchConfidence: 'probable', reason: 'Own-account / sweep / linked transfer keyword' });
      }
    }

    // F. Repeated Transaction Analysis (group by normalized description + similar/exact amount)
    const repeatBuckets = new Map();
    for (const t of chronoTxns) {
      const amtPaise = t.debitPaise > 0 ? t.debitPaise : t.creditPaise;
      if (amtPaise === 0) continue;
      const normDesc = normalizeNarrationForRepeat(t.description);
      if (!normDesc || normDesc.length < 3) continue;
      // Bucket by normalized description + direction + rounded 1% amount key (or exact for small sums)
      const bucketKey = `${t.debitPaise > 0 ? 'DR' : 'CR'}|${normDesc}`;
      if (!repeatBuckets.has(bucketKey)) repeatBuckets.set(bucketKey, []);
      repeatBuckets.get(bucketKey).push(t);
    }

    const repeatedGroups = [];
    for (const [, group] of repeatBuckets.entries()) {
      if (group.length < 2) continue;
      // Split into sub-clusters where amounts are within 5% or exact
      const clusters = [];
      for (const t of group) {
        const amt = t.debitPaise > 0 ? t.debitPaise : t.creditPaise;
        let placed = false;
        for (const cl of clusters) {
          const refAmt = cl[0].debitPaise > 0 ? cl[0].debitPaise : cl[0].creditPaise;
          if (refAmt === amt || Math.abs(amt - refAmt) <= Math.max(500, refAmt * 0.05)) {
            cl.push(t);
            placed = true;
            break;
          }
        }
        if (!placed) clusters.push([t]);
      }

      for (const cl of clusters) {
        if (cl.length < 2) continue;
        const totalPaise = cl.reduce((acc, x) => acc + (x.debitPaise > 0 ? x.debitPaise : x.creditPaise), 0);
        const dates = cl.map(x => x.date).filter(Boolean);
        const uniqueMonths = new Set(dates.map(d => d.slice(0, 7)));
        const frequency = uniqueMonths.size >= 2 && uniqueMonths.size === cl.length
          ? 'Monthly'
          : uniqueMonths.size >= 2
            ? 'Recurring'
            : 'Frequent';
        repeatedGroups.push({
          groupLabel: cl[0].description,
          category: cl[0].category,
          direction: cl[0].debitPaise > 0 ? 'debit' : 'credit',
          count: cl.length,
          totalPaise,
          avgAmountPaise: Math.round(totalPaise / cl.length),
          frequency,
          dates
        });
      }
    }
    repeatedGroups.sort((a, b) => b.totalPaise - a.totalPaise);

    // L. ABB — Average Bank Balance (Daily Closing Balance Carry-Forward Method)
    const abb = computeABB(chronoTxns, {
      openingBalancePaise,
      periodStart: options.periodStart || null,
      periodEnd: options.periodEnd || null
    });

    // Reconciliation — closing balance comes from the last running balance printed on the statement
    const lastBalIdx = (() => {
      for (let k = chronoTxns.length - 1; k >= 0; k--) if (chronoTxns[k].balancePaise !== null) return k;
      return -1;
    })();
    const statedFooter = normalized.statedClosingBalancePaise ?? null;
    let statementClosingPaise = null;
    let closingSource = 'unavailable';
    if (lastBalIdx !== -1 && (lastBalIdx === chronoTxns.length - 1 || statedFooter === null)) {
      statementClosingPaise = chronoTxns[lastBalIdx].balancePaise;
      closingSource = 'last_transaction_balance';
    } else if (statedFooter !== null) {
      statementClosingPaise = statedFooter;
      closingSource = 'statement_footer';
    }

    if (openingBalancePaise !== null && statementClosingPaise !== null && openingBalancePaise < 0 && statementClosingPaise < 0) {
      warnings.push('Balances are negative throughout — this looks like an overdraft / cash-credit (OD/CC) account, so the balance shown is the amount owed to the bank (Dr).');
    }

    const expectedClosingPaise = openingBalancePaise !== null
      ? openingBalancePaise + totalCreditPaise - totalDebitPaise
      : null;

    let reconciliationDiffPaise = null;
    let reconciliationStatus = 'unavailable';
    if (expectedClosingPaise !== null && statementClosingPaise !== null) {
      reconciliationDiffPaise = expectedClosingPaise - statementClosingPaise;
      reconciliationStatus = reconciliationDiffPaise === 0 ? 'matched' : 'mismatch';
    }

    // Monthly & Cash Flow Stability Summary
    const sortedMonths = Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month));
    const monthlySummary = sortedMonths.map(m => {
      const netPaise = m.creditPaise - m.debitPaise;
      const dt = new Date(`${m.month}-01T00:00:00Z`);
      return {
        month: m.month,
        label: dt.toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
        creditPaise: m.creditPaise,
        debitPaise: m.debitPaise,
        netPaise,
        creditCount: m.creditCount,
        debitCount: m.debitCount,
        txnCount: m.txnCount,
        closingBalancePaise: m.closingBalancePaise,
        status: netPaise > 0 ? 'Surplus' : netPaise < 0 ? 'Deficit' : 'Balanced'
      };
    });

    const cashFlowStability = computeCashFlowStability(monthlySummary, openingBalancePaise, statementClosingPaise);

    const periodStart = abb.periodStart || (validDated.length ? chronoTxns.find(t => t.date)?.date : null);
    const periodEnd = abb.periodEnd || (validDated.length ? [...chronoTxns].reverse().find(t => t.date)?.date : null);

    const bankCheck = compareWithBankStated(extractBankStatedFigures(normalized.rawText || options.rawText || ''), {
      opening: openingBalancePaise,
      closing: statementClosingPaise,
      totalDebit: totalDebitPaise,
      totalCredit: totalCreditPaise,
      debitCount,
      creditCount
    });

    return {
      bankCheck,
      rawText: normalized.rawText || options.rawText || '',
      metadata: {
        bankName: normalized.bankName || 'Indian Bank Statement',
        maskedAccount: normalized.maskedAccount || null,
        holderName: normalized.holderName || null,
        mobileNumber: normalized.mobileNumber || null,
        periodStart,
        periodEnd,
        totalTransactions: chronoTxns.length,
        duplicatesRemoved: duplicateRows.length,
        duplicateRows,
        warnings,
        continuityMismatches
      },
      transactions: chronoTxns,
      summary: {
        totalCreditPaise,
        totalDebitPaise,
        netCashFlowPaise: totalCreditPaise - totalDebitPaise,
        totalTransactions: chronoTxns.length,
        creditCount,
        debitCount,
        otherCount,
        minBalance,
        maxBalance,
        abb,
        categoryTotalsPaise
      },
      achAnalysis: {
        count: achTxns.length,
        debitPaise: achDebitPaise,
        creditPaise: achCreditPaise,
        returnCount: achReturnTxns.length,
        transactions: achTxns,
        returns: achReturnTxns
      },
      returnAnalysis: {
        count: returnTxns.length,
        totalAmountPaise: returnTotalPaise,
        transactions: returnTxns
      },
      debitAnalysis: {
        totalPaise: totalDebitPaise,
        count: debitCount,
        monthly: monthlySummary.map(m => ({ month: m.month, label: m.label, debitPaise: m.debitPaise, count: m.debitCount })),
        transactions: chronoTxns.filter(t => t.debitPaise > 0)
      },
      creditAnalysis: {
        totalPaise: totalCreditPaise,
        count: creditCount,
        monthly: monthlySummary.map(m => ({ month: m.month, label: m.label, creditPaise: m.creditPaise, count: m.creditCount })),
        transactions: chronoTxns.filter(t => t.creditPaise > 0)
      },
      ecsAnalysis: {
        count: ecsTxns.length,
        debitPaise: ecsDebitPaise,
        creditPaise: ecsCreditPaise,
        transactions: ecsTxns
      },
      selfTransactionAnalysis: {
        confirmedCount: selfConfirmed.length,
        probableCount: selfProbable.length,
        confirmed: selfConfirmed,
        probable: selfProbable
      },
      repeatedTransactionAnalysis: {
        groupCount: repeatedGroups.length,
        totalRepeatedTransactions: repeatedGroups.reduce((a, g) => a + g.count, 0),
        totalRepeatedAmountPaise: repeatedGroups.reduce((a, g) => a + g.totalPaise, 0),
        groups: repeatedGroups
      },
      reconciliation: {
        openingBalancePaise,
        openingSource,
        totalCreditPaise,
        totalDebitPaise,
        expectedClosingPaise,
        statementClosingPaise,
        closingSource,
        differencePaise: reconciliationDiffPaise,
        status: reconciliationStatus
      },
      monthlySummary,
      cashFlowStability
    };
  }

  function computeABB(chronoTxns, opts = {}) {
    const datedWithBal = chronoTxns.filter(t => t.date && t.balancePaise !== null);
    if (datedWithBal.length > 0) {
      const startIso = opts.periodStart && opts.periodStart <= datedWithBal[0].date
        ? opts.periodStart
        : datedWithBal[0].date;
      const lastDate = datedWithBal[datedWithBal.length - 1].date;
      const endIso = opts.periodEnd && opts.periodEnd >= lastDate
        ? opts.periodEnd
        : lastDate;

      // Map each date to its last closing balance on that day
      const eodMap = new Map();
      for (const t of datedWithBal) {
        eodMap.set(t.date, t.balancePaise);
      }

      // Determine starting balance prior to startIso (if openingBalance available or first txn's prior balance)
      let runningBal = opts.openingBalancePaise !== null && opts.openingBalancePaise !== undefined
        ? opts.openingBalancePaise
        : (startIso < datedWithBal[0].date
          ? datedWithBal[0].balancePaise - datedWithBal[0].creditPaise + datedWithBal[0].debitPaise
          : eodMap.get(startIso));

      const startMs = Date.parse(`${startIso}T00:00:00Z`);
      const endMs = Date.parse(`${endIso}T00:00:00Z`);
      const dayMs = 86400000;
      const totalDays = Math.round((endMs - startMs) / dayMs) + 1;

      if (totalDays > 0 && totalDays <= 3660) {
        let sumPaise = 0;
        for (let cur = startMs; cur <= endMs; cur += dayMs) {
          const dIso = new Date(cur).toISOString().slice(0, 10);
          if (eodMap.has(dIso)) {
            runningBal = eodMap.get(dIso);
          }
          sumPaise += runningBal;
        }
        return {
          abbPaise: Math.round(sumPaise / totalDays),
          dayCount: totalDays,
          periodStart: startIso,
          periodEnd: endIso,
          method: 'daily_closing_balance',
          methodLabel: 'Daily Closing Balance (Carry-Forward Method)'
        };
      }
    }

    // Fallback: transaction-level balance mean when dates are incomplete
    const withBal = chronoTxns.filter(t => t.balancePaise !== null);
    if (withBal.length > 0) {
      const sum = withBal.reduce((a, t) => a + t.balancePaise, 0);
      return {
        abbPaise: Math.round(sum / withBal.length),
        dayCount: withBal.length,
        periodStart: null,
        periodEnd: null,
        method: 'transaction_level_balance',
        methodLabel: 'Transaction-Level Balance Mean (Fallback — calendar dates unavailable)'
      };
    }

    return {
      abbPaise: null,
      dayCount: 0,
      periodStart: null,
      periodEnd: null,
      method: 'unavailable',
      methodLabel: 'Balance column unavailable in statement'
    };
  }

  function computeCoeffVariation(values) {
    if (!values.length) return { cv: null, label: 'Insufficient Data' };
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    if (mean <= 0) return { cv: null, label: 'No Credits Observed' };
    const variance = values.reduce((acc, v) => acc + Math.pow(v - mean, 2), 0) / values.length;
    const std = Math.sqrt(variance);
    const cv = std / mean;
    if (cv <= 0.25) return { cv: Number(cv.toFixed(2)), label: 'High Consistency (Low Variance)' };
    if (cv <= 0.60) return { cv: Number(cv.toFixed(2)), label: 'Moderate Consistency' };
    return { cv: Number(cv.toFixed(2)), label: 'Variable Monthly Pattern' };
  }

  function computeCashFlowStability(monthlySummary, openingBalancePaise, closingBalancePaise) {
    const count = monthlySummary.length;
    if (count === 0) {
      return {
        monthCount: 0,
        avgMonthlyCreditPaise: 0,
        avgMonthlyDebitPaise: 0,
        avgMonthlyNetPaise: 0,
        creditConsistency: 'Insufficient Data',
        debitConsistency: 'Insufficient Data',
        balanceTrend: 'Unavailable',
        surplusMonths: 0,
        deficitMonths: 0,
        note: 'Cash flow metrics require dated transactions across one or more months.'
      };
    }

    const totalC = monthlySummary.reduce((a, m) => a + m.creditPaise, 0);
    const totalD = monthlySummary.reduce((a, m) => a + m.debitPaise, 0);
    const avgC = Math.round(totalC / count);
    const avgD = Math.round(totalD / count);
    const avgNet = Math.round((totalC - totalD) / count);

    const creditCV = computeCoeffVariation(monthlySummary.map(m => m.creditPaise));
    const debitCV = computeCoeffVariation(monthlySummary.map(m => m.debitPaise));

    let balanceTrend = 'Flat / Neutral';
    if (openingBalancePaise !== null && closingBalancePaise !== null) {
      const diff = closingBalancePaise - openingBalancePaise;
      if (diff > Math.max(10000, Math.abs(openingBalancePaise) * 0.05)) balanceTrend = 'Upward Trend';
      else if (diff < -Math.max(10000, Math.abs(openingBalancePaise) * 0.05)) balanceTrend = 'Downward Trend';
    }

    return {
      monthCount: count,
      avgMonthlyCreditPaise: avgC,
      avgMonthlyDebitPaise: avgD,
      avgMonthlyNetPaise: avgNet,
      creditConsistency: creditCV.label,
      creditCvValue: creditCV.cv,
      debitConsistency: debitCV.label,
      debitCvValue: debitCV.cv,
      balanceTrend,
      surplusMonths: monthlySummary.filter(m => m.status === 'Surplus').length,
      deficitMonths: monthlySummary.filter(m => m.status === 'Deficit').length,
      note: 'Transparent summary based strictly on observed transactions in the uploaded period. A single statement should not alone classify overall financial stability.'
    };
  }

  return {
    DEFAULT_RULES,
    parseAmountToPaise,
    parseBalanceWithDrCr,
    paiseToRupees,
    formatINR,
    parseDateToISO,
    detectPreferMDY,
    detectBankName,
    extractMaskedAccount,
    extractAccountHolderName,
    extractMobileNumber,
    extractHeaderBalances,
    mapHeaderColumns,
    findHeaderRowIndex,
    normalizeMatrixToTransactions,
    normalizeObjectRows,
    parsePdfTextItemsToMatrix,
    extractBestFromPdfItems,
    scoreNormalization,
    _pdf: { buildPdfLines, findHeaderCandidates, buildMatrixFromHeader },
    parseUnstructuredTextLines,
    detectReturnTransaction,
    analyzeTransactions,
    extractBankStatedFigures,
    compareWithBankStated
  };
});
