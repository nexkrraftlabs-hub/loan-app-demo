import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const sandbox = { window: {}, globalThis: {} };
sandbox.globalThis = sandbox;
vm.runInNewContext(fs.readFileSync(new URL('../assets/js/statement-engine.js', import.meta.url), 'utf8'), sandbox);
const engine = sandbox.SRSStatementEngine;

const {
  parseAmountToPaise,
  parseBalanceWithDrCr,
  paiseToRupees,
  formatINR,
  parseDateToISO,
  normalizeMatrixToTransactions,
  parsePdfTextItemsToMatrix,
  detectReturnTransaction,
  analyzeTransactions
} = engine;

test('decimal-safe integer paise parsing avoids IEEE-754 drift and handles Indian formats', () => {
  assert.equal(parseAmountToPaise('0.10') + parseAmountToPaise('0.20'), 30);
  assert.equal(paiseToRupees(parseAmountToPaise('1,23,456.78')), 123456.78);
  assert.equal(parseAmountToPaise('₹ 12,50,000.50'), 125000050);
  assert.equal(parseAmountToPaise('(4,500.25)'), -450025);
  assert.equal(parseAmountToPaise('1500.00-'), -150000);
  assert.equal(parseBalanceWithDrCr('8,250.00 Dr'), -825000);
  assert.equal(parseBalanceWithDrCr('8,250.00 Cr'), 825000);
  assert.equal(parseAmountToPaise('—'), null);
  assert.equal(formatINR(-825050), '-₹ 8,250.50');
});

test('Indian date normalization handles DD/MM/YYYY, DD-MMM-YYYY, YYYY-MM-DD, and Excel serials', () => {
  assert.equal(parseDateToISO('05/01/2026'), '2026-01-05');
  assert.equal(parseDateToISO('25-03-2026'), '2026-03-25');
  assert.equal(parseDateToISO('07-Feb-2026'), '2026-02-07');
  assert.equal(parseDateToISO('2026-03-19'), '2026-03-19');
  assert.equal(parseDateToISO(46023), '2026-01-01');
});

test('ABB Daily Closing Balance carry-forward calculation is exact (not naive transaction mean)', () => {
  const matrix = [
    ['Date', 'Description', 'Debit', 'Credit', 'Balance'],
    ['01/01/2026', 'Opening Balance', '', '', '10,000.00'],
    ['01/01/2026', 'UPI/GROCERY', '2,000.00', '', '8,000.00'],
    // Days 02 and 03 have no transactions -> carried forward at 8,000.00 each
    ['04/01/2026', 'NEFT CR CLIENT', '', '4,000.00', '12,000.00']
  ];
  const normalized = normalizeMatrixToTransactions(matrix);
  const report = analyzeTransactions(normalized);

  // (8000 + 8000 + 8000 + 12000) / 4 = 9000.00
  assert.equal(report.summary.abb.method, 'daily_closing_balance');
  assert.equal(report.summary.abb.dayCount, 4);
  assert.equal(paiseToRupees(report.summary.abb.abbPaise), 9000);
  assert.equal(paiseToRupees(report.summary.minBalance.paise), 8000);
  assert.equal(paiseToRupees(report.summary.maxBalance.paise), 12000);
  assert.equal(report.reconciliation.status, 'matched');
  assert.equal(report.reconciliation.differencePaise, 0);
});

test('Multi-bank header detection skips bank banner rows, repeated headers, summary rows, and handles reverse chronology', () => {
  const iciciMatrix = [
    ['ICICI BANK LIMITED', '', '', '', '', ''],
    ['Account Holder: RAJESH KUMAR', '', 'Account No: 000401554321', '', '', ''],
    ['Statement Summary', '', '', '', '', ''],
    ['Txn Date', 'Value Date', 'Transaction Particulars', 'Chq/Ref No', 'Amount', 'Dr/Cr', 'Available Balance'],
    // Reverse chronological order (newest first)
    ['10-Feb-2026', '10-Feb-2026', 'ACH RETURN NACH REJECT CHARGES', 'RTN991', '590.00', 'DR', '1,15,410.00'],
    ['05-Feb-2026', '05-Feb-2026', 'REFUND/AMAZON PAY RETURN CREDIT', 'AMZ882', '1,000.00', 'CR', '1,16,000.00'],
    // Repeated header mid-export
    ['Txn Date', 'Value Date', 'Transaction Particulars', 'Chq/Ref No', 'Amount', 'Dr/Cr', 'Available Balance'],
    ['02-Feb-2026', '02-Feb-2026', 'ECS/HDFC MUTUAL FUND SIP', 'ECS441', '5,000.00', 'DR', '1,15,000.00'],
    ['01-Feb-2026', '01-Feb-2026', 'NEFT CR SALARY INFOSYS', 'SAL001', '1,20,000.00', 'CR', '1,20,000.00'],
    ['01-Feb-2026', '01-Feb-2026', 'Opening Balance', '', '', '', '0.00']
  ];

  const normalized = normalizeMatrixToTransactions(iciciMatrix, { fileName: 'icici_feb.xlsx' });
  assert.equal(normalized.bankName, 'ICICI Bank');
  assert.equal(normalized.maskedAccount, 'XXXX-XXXX-4321');
  assert.equal(normalized.holderName, 'RAJESH KUMAR');

  const report = analyzeTransactions(normalized);
  assert.equal(report.summary.totalTransactions, 4);
  assert.equal(report.summary.creditCount, 2);
  assert.equal(report.summary.debitCount, 2);
  assert.equal(paiseToRupees(report.summary.totalCreditPaise), 121000);
  assert.equal(paiseToRupees(report.summary.totalDebitPaise), 5590);

  // Return detection: MUST include ACH RETURN NACH REJECT CHARGES, MUST exclude AMAZON PAY RETURN CREDIT!
  assert.equal(report.returnAnalysis.count, 1);
  assert.equal(paiseToRupees(report.returnAnalysis.totalAmountPaise), 590);
  assert.equal(report.returnAnalysis.transactions[0].returnType, 'ACH / NACH Return');

  // ACH & ECS counts
  assert.equal(report.achAnalysis.count, 1);
  assert.equal(report.achAnalysis.returnCount, 1);
  assert.equal(report.ecsAnalysis.count, 1);
  assert.equal(paiseToRupees(report.ecsAnalysis.debitPaise), 5000);

  // Reconciliation: 0 + 121000 - 5590 = 115410
  assert.equal(report.reconciliation.status, 'matched');
  assert.equal(paiseToRupees(report.reconciliation.expectedClosingPaise), 115410);
});

test('Self-transfers distinguish confirmed vs probable, and negative balances work accurately', () => {
  const rows = [
    { Date: '2026-01-01', Description: 'SELF TRANSFER TO HDFC OWN ACCOUNT', Debit: '10,000.00', Credit: '', Balance: '-2,500.00' },
    { Date: '2026-01-05', Description: 'AUTOSWEEP MOD TRF', Debit: '5,000.00', Credit: '', Balance: '5,000.00' },
    { Date: '2026-01-10', Description: 'UPI/NEFT RAJESH KUMAR', Debit: '', Credit: '15,000.00', Balance: '20,000.00' }
  ];
  const report = analyzeTransactions(rows, { holderName: 'RAJESH KUMAR', openingBalancePaise: 750000 });
  assert.equal(report.selfTransactionAnalysis.confirmedCount, 2); // explicit SELF TRANSFER + holder name NEFT match
  assert.equal(report.selfTransactionAnalysis.probableCount, 1);  // AUTOSWEEP MOD TRF
  assert.equal(paiseToRupees(report.summary.minBalance.paise), -2500);
});

test('Repeated transactions group monthly EMIs & Rent without flagging false returns', () => {
  const rows = [
    { Date: '2026-01-03', Narration: 'ACH/HDFC HOME LOAN EMI/HL9921', Debit: '18500', Credit: '0', Balance: '100000' },
    { Date: '2026-02-03', Narration: 'ACH/HDFC HOME LOAN EMI/HL9921', Debit: '18500', Credit: '0', Balance: '81500' },
    { Date: '2026-03-03', Narration: 'ACH/HDFC HOME LOAN EMI/HL9921', Debit: '18500', Credit: '0', Balance: '63000' },
    { Date: '2026-01-05', Narration: 'UPI/RENT JAN/KUMAR', Debit: '20000', Credit: '0', Balance: '80000' },
    { Date: '2026-02-05', Narration: 'UPI/RENT FEB/KUMAR', Debit: '20000', Credit: '0', Balance: '60000' }
  ];
  const report = analyzeTransactions(rows);
  assert.equal(report.repeatedTransactionAnalysis.groupCount, 2);
  assert.equal(report.repeatedTransactionAnalysis.groups[0].frequency, 'Monthly');
});

test('Reconciliation reports mismatch cleanly without altering transaction amounts', () => {
  const rows = [
    { Date: '2026-03-01', Description: 'Salary Credit', Debit: '', Credit: '50,000.00', Balance: '60,000.00' },
    { Date: '2026-03-02', Description: 'Utility Bill', Debit: '5,000.00', Credit: '', Balance: '54,000.00' } // off by 1000!
  ];
  const report = analyzeTransactions(rows, { openingBalancePaise: 1000000, statedClosingBalancePaise: 5400000 });
  assert.equal(report.reconciliation.status, 'mismatch');
  assert.equal(paiseToRupees(report.reconciliation.expectedClosingPaise), 55000);
  assert.equal(paiseToRupees(report.reconciliation.statementClosingPaise), 54000);
  assert.equal(paiseToRupees(report.reconciliation.differencePaise), 1000);
  assert.equal(report.metadata.continuityMismatches.length, 1);
});

test('Duplicate rows across multi-page PDF exports are detected and excluded', () => {
  const pagesItems = [
    [
      { str: 'STATE BANK OF INDIA', x: 50, y: 780, width: 120 },
      { str: 'Txn Date', x: 40, y: 740, width: 45 },
      { str: 'Description', x: 120, y: 740, width: 120 },
      { str: 'Debit', x: 320, y: 740, width: 40 },
      { str: 'Credit', x: 390, y: 740, width: 40 },
      { str: 'Balance', x: 460, y: 740, width: 50 },
      { str: '01/03/2026', x: 40, y: 710, width: 50 },
      { str: 'IMPS CREDIT', x: 120, y: 710, width: 70 },
      { str: '25,000.00', x: 390, y: 710, width: 50 },
      { str: '25,000.00', x: 460, y: 710, width: 50 }
    ],
    [
      // Repeated header + duplicate row on page 2
      { str: 'Txn Date', x: 40, y: 740, width: 45 },
      { str: 'Description', x: 120, y: 740, width: 120 },
      { str: 'Debit', x: 320, y: 740, width: 40 },
      { str: 'Credit', x: 390, y: 740, width: 40 },
      { str: 'Balance', x: 460, y: 740, width: 50 },
      { str: '01/03/2026', x: 40, y: 710, width: 50 },
      { str: 'IMPS CREDIT', x: 120, y: 710, width: 70 },
      { str: '25,000.00', x: 390, y: 710, width: 50 },
      { str: '25,000.00', x: 460, y: 710, width: 50 },
      { str: '02/03/2026', x: 40, y: 690, width: 50 },
      { str: 'ATM WITHDRAWAL', x: 120, y: 690, width: 80 },
      { str: '2,000.00', x: 320, y: 690, width: 45 },
      { str: '23,000.00', x: 460, y: 690, width: 50 }
    ]
  ];

  const { matrix } = parsePdfTextItemsToMatrix(pagesItems);
  const norm = normalizeMatrixToTransactions(matrix);
  const report = analyzeTransactions(norm);
  assert.equal(report.metadata.bankName, 'State Bank of India');
  assert.equal(report.metadata.duplicatesRemoved, 1);
  assert.equal(report.summary.totalTransactions, 2);
  assert.equal(paiseToRupees(report.summary.totalCreditPaise), 25000);
  assert.equal(paiseToRupees(report.summary.totalDebitPaise), 2000);
});

test('Missing balances do not fabricate zero balances or fake ABB', () => {
  const rows = [
    { Date: '2026-01-01', Description: 'Credit A', Debit: '', Credit: '1000', Balance: '' },
    { Date: '2026-01-02', Description: 'Debit B', Debit: '400', Credit: '', Balance: '' }
  ];
  const report = analyzeTransactions(rows);
  assert.equal(report.summary.abb.method, 'unavailable');
  assert.equal(report.summary.abb.abbPaise, null);
  assert.equal(report.summary.minBalance, null);
  assert.equal(report.reconciliation.status, 'unavailable');
});

test('extractMobileNumber extracts labeled Indian mobile numbers from statement headers', () => {
  const matrix = [
    ['HDFC BANK LTD', '', '', '', ''],
    ['Account Holder: AMIT VERMA', 'Mobile No: +91 98765-43210', 'Account No: 501001234567', '', ''],
    ['Date', 'Description', 'Debit', 'Credit', 'Balance'],
    ['01/03/2026', 'NEFT CR SALARY', '', '50,000.00', '50,000.00']
  ];
  const norm = normalizeMatrixToTransactions(matrix);
  const report = analyzeTransactions(norm);
  assert.equal(report.metadata.holderName, 'AMIT VERMA');
  assert.equal(report.metadata.mobileNumber, '+91 9876543210');
});

test('running balance repairs swapped Dr/Cr columns, unlabeled amounts and glued Cr/Dr markers', () => {
  assert.equal(parseAmountToPaise('1,234.50Cr'), 123450);
  assert.equal(parseBalanceWithDrCr('5,000.00Dr'), -500000);

  // Debit/Credit values landed in the wrong columns for two rows; balance column is authoritative
  const matrix = [
    ['Date', 'Narration', 'Withdrawal Amt.', 'Deposit Amt.', 'Closing Balance'],
    ['01/04/2024', 'NEFT CR SALARY', '', '50,000.00', '60,000.00'],
    ['02/04/2024', 'UPI SWIGGY', '', '500.00', '59,500.00'],
    ['03/04/2024', 'IMPS REFUND', '1,000.00', '', '60,500.00'],
    ['04/04/2024', 'ATM WDL', '2,000.00', '', '58,500.00']
  ];
  const report = analyzeTransactions(normalizeMatrixToTransactions(matrix));
  assert.equal(paiseToRupees(report.summary.totalDebitPaise), 2500);
  assert.equal(paiseToRupees(report.summary.totalCreditPaise), 51000);
  assert.equal(report.summary.debitCount, 2);
  assert.equal(paiseToRupees(report.reconciliation.openingBalancePaise), 10000);
  assert.equal(report.reconciliation.status, 'matched');

  // Single Amount column + empty Dr/Cr type cells, newest-first ordering
  const m2 = [
    ['Txn Date', 'Particulars', 'Dr/Cr', 'Amount', 'Balance'],
    ['05/04/2024', 'RENT', '', '15,000.00', '35,000.00 Cr'],
    ['04/04/2024', 'SALARY', '', '40,000.00', '50,000.00 Cr'],
    ['03/04/2024', 'GROCERY', '', '1,000.00', '10,000.00 Cr']
  ];
  const r2 = analyzeTransactions(normalizeMatrixToTransactions(m2));
  assert.equal(paiseToRupees(r2.reconciliation.openingBalancePaise), 11000);
  assert.equal(paiseToRupees(r2.summary.totalCreditPaise), 40000);
  assert.equal(paiseToRupees(r2.summary.totalDebitPaise), 16000);
  assert.equal(paiseToRupees(r2.reconciliation.statementClosingPaise), 35000);
  assert.equal(r2.reconciliation.status, 'matched');
});

test('PDF text without a detectable table header falls back to line parsing with exact reconciliation', () => {
  const text = [
    'PUNJAB NATIONAL BANK',
    '01/04/2024 UPI/DR/SWIGGY 250.00 9,750.00',
    '02/04/2024 NEFT CR SALARY ACME 20,000.00 29,750.00',
    '02/04/2024 ATM WDL 1,000.00 28,750.00'
  ].join('\n');
  const { matrix } = engine.parseUnstructuredTextLines(text);
  const r = analyzeTransactions(normalizeMatrixToTransactions(matrix));
  assert.equal(paiseToRupees(r.summary.totalCreditPaise), 20000);
  assert.equal(paiseToRupees(r.summary.totalDebitPaise), 1250);
  assert.equal(r.reconciliation.status, 'matched');
});

test('PDF extraction ignores a decoy summary header and re-joins per-glyph text', () => {
  const glyphLine = (y, parts) => parts.flatMap(([x, s, right]) => {
    const w = 3.5;
    let cx = right ? x - s.length * w : x;
    return [...s].map(ch => { const it = { str: ch, x: cx, y, width: w, h: 7 }; cx += w; return it; });
  });
  const page = [
    ...glyphLine(800, [[20, 'Statement Date'], [110, 'Opening Balance'], [200, 'Total Debit'], [290, 'Total Credit'], [380, 'Closing Balance']]),
    ...glyphLine(790, [[20, '30/06/2025'], [110, '1,000.00'], [200, '300.00'], [290, '500.00'], [380, '1,200.00']]),
    ...glyphLine(760, [[20, 'Date'], [70, 'Remarks'], [430, 'Withdrawals', true], [500, 'Deposits', true], [575, 'Balance', true]]),
    ...glyphLine(748, [[20, '01/04/2025'], [70, 'UPI SWIGGY'], [430, '300.00', true], [575, '700.00', true]]),
    ...glyphLine(736, [[20, '02/04/2025'], [70, 'NEFT CR SALARY'], [500, '500.00', true], [575, '1,200.00', true]])
  ];
  const norm = engine.extractBestFromPdfItems([page], {});
  const r = analyzeTransactions(norm);
  assert.equal(r.summary.totalTransactions, 2);
  assert.equal(paiseToRupees(r.summary.totalDebitPaise), 300);
  assert.equal(paiseToRupees(r.summary.totalCreditPaise), 500);
  assert.equal(paiseToRupees(r.reconciliation.openingBalancePaise), 1000);
  assert.equal(r.reconciliation.status, 'matched');
});

test('PDF rows whose cells wrap over several lines (OD/CC detailed statement, wrapped minus sign) are rebuilt and reconcile', () => {
  const it = (y, x, str) => ({ str, x, y, width: str.length * 4.2, h: 7 });
  const R = (y, r, str) => it(y, r - str.length * 4.2, str);
  const page = [
    it(545, 94, 'Sl'), it(545, 112, 'Tran'), it(545, 175, 'Transaction'), it(545, 334, 'Transaction'),
    it(545, 397, 'Withdra'), it(545, 436, 'Deposit'), it(545, 473, 'Balance'),
    it(537, 92, 'No'), it(537, 118, 'Id'), it(537, 188, 'Date'), it(537, 340, 'Remarks'), it(537, 397, 'wal (Dr)'), it(537, 443, '(Cr)'),
    // Overdraft account: balance is negative and its "-" sign sits alone on the first line of the row.
    // Row 1: deposit (reduces the overdraft); amount & balance wrap
    it(518, 90, '1'), it(518, 109, 'S1001'), it(518, 175, '05/Nov/2025'), it(518, 322, 'NEFT-'), R(518, 467, '7,00,000.'), it(518, 502, '-'),
    it(511, 109, '0001'), it(511, 322, 'ABCD0000000001'), R(511, 467, '00'), R(511, 512, '1,13,50,0'),
    it(504, 322, 'ON 05.11.2025'), R(504, 512, '00.25'),
    // Row 2: withdrawal (increases the overdraft)
    it(472, 90, '2'), it(472, 109, 'S1002'), it(472, 175, '05/Nov/2025'), it(472, 322, 'NEFT/XYZ'), R(472, 429, '2,40,500.'), it(472, 502, '-'),
    it(465, 322, 'SAMPLE FOODS'), R(465, 429, '00'), R(465, 512, '1,15,90,5'),
    it(458, 322, 'LIMITED'), R(458, 512, '00.25'),
    // Row 3: another deposit
    it(440, 90, '3'), it(440, 109, 'S1003'), it(440, 175, '06/Nov/2025'), it(440, 322, 'NEFT-'), R(440, 467, '12,00,000'), it(440, 502, '-'),
    it(433, 322, 'TEST TRADERS'), R(433, 467, '.00'), R(433, 512, '1,03,90,5'),
    R(426, 512, '00.25'),
    // Footer that must not merge into row 3
    it(400, 90, 'Page Total Opening Bal: -1,20,50,000.25 Withdrawls: 2,40,500.00 Deposits: 19,00,000.00'),
    it(390, 90, '----------End Of Statement----------')
  ];
  const r = analyzeTransactions(engine.extractBestFromPdfItems([page], {}));
  assert.equal(r.summary.totalTransactions, 3);
  assert.equal(paiseToRupees(r.reconciliation.openingBalancePaise), -12050000.25);
  assert.equal(paiseToRupees(r.summary.totalCreditPaise), 1900000);
  assert.equal(paiseToRupees(r.summary.totalDebitPaise), 240500);
  assert.equal(paiseToRupees(r.reconciliation.statementClosingPaise), -10390500.25);
  assert.ok(!r.metadata.warnings.some(w => /opposite way/.test(w)), 'labels must not be reported as inverted');
  assert.ok(r.metadata.warnings.some(w => /overdraft/i.test(w)));
  assert.equal(r.reconciliation.status, 'matched');
});

test('PDF with a single signed "DEBIT/CREDIT (₹)" column and rows printed out of posting order reconciles', () => {
  const it = (y, x, str) => ({ str, x, y, width: str.length * 4.2, h: 7 });
  const R = (y, r, str) => it(y, r - str.length * 4.2, str);
  const row = (y, n, date, desc, amt, bal) => [it(y, 62, n), it(y, 75, date), it(y, 202, desc), R(y, 461, amt), R(y, 523, bal)];
  const page = [
    it(719, 62, '#'), it(719, 75, 'TRANSACTION DATE'), it(719, 202, 'TRANSACTION DETAILS'), it(719, 407, 'DEBIT/CREDIT(₹)'), it(719, 483, 'BALANCE(₹)'),
    ...row(690, '1', '03 Mar 2026', 'Opening cash deposit', '+10,000.00', '60,000.00'),
    // Same day: printed fee first, but the bank posted the payment first (balances follow posting order)
    ...row(670, '2', '03 Mar 2026', 'Service fee', '-3.00', '55,997.00'),
    ...row(650, '3', '03 Mar 2026', 'GST on fee', '-0.54', '55,996.46'),
    ...row(630, '4', '03 Mar 2026', 'Loan payment', '-4,000.00', '56,000.00'),
    ...row(610, '5', '04 Mar 2026', 'NEFT received', '+1,500.00', '57,496.46')
  ];
  const r = analyzeTransactions(engine.extractBestFromPdfItems([page], {}));
  assert.equal(r.summary.totalTransactions, 5);
  assert.equal(paiseToRupees(r.reconciliation.openingBalancePaise), 50000);
  assert.equal(paiseToRupees(r.summary.totalCreditPaise), 11500);
  assert.equal(paiseToRupees(r.summary.totalDebitPaise), 4003.54);
  assert.equal(paiseToRupees(r.reconciliation.statementClosingPaise), 57496.46);
  assert.equal(r.reconciliation.status, 'matched');
  assert.equal(r.metadata.continuityMismatches.length, 0);
});

test('PDF rows whose date line sits in the middle with balance halves above and below are rebuilt', () => {
  const it = (y, x, str) => ({ str, x, y, width: str.length * 4.2, h: 7 });
  const R = (y, r, str) => it(y, r - str.length * 4.2, str);
  const band = (y, id, date, desc1, desc2, dr, cr, balTop, balBottom) => [
    it(y + 8, 259, desc1), R(y + 8, 945, balTop),
    it(y, 65, id), it(y, 165, date), ...(dr ? [R(y, 745, dr)] : []), ...(cr ? [R(y, 845, cr)] : []),
    it(y - 8, 259, desc2), R(y - 8, 945, balBottom)
  ];
  const page = [
    it(731, 662, 'Dr Amount'), it(731, 762, 'Cr Amount'),
    it(722, 72, 'Txn No.'), it(722, 168, 'Txn Date'), it(722, 285, 'Description'), it(722, 871, 'Balance'),
    // Newest first, overdraft balances
    ...band(660, 'S1003', '05-11-2025', 'NEFT_OUT:ABC', 'TEST TRADERS', '2,00,000.00', '', '10,02,000.', '00 Dr.'),
    ...band(600, 'S1002', '04-11-2025', 'UPI/CR/1234', 'SAMPLE', '', '50,000.00', '8,02,000.', '00 Dr.'),
    ...band(540, 'S1001', '03-11-2025', 'CHARGES FOR', 'RTGS', '2,000.00', '', '8,52,000.', '00 Dr.'),
    it(18, 901, 'Page No'), it(18, 951, '1')
  ];
  const r = analyzeTransactions(engine.extractBestFromPdfItems([page], {}));
  assert.equal(r.summary.totalTransactions, 3);
  assert.equal(paiseToRupees(r.reconciliation.openingBalancePaise), -850000);
  assert.equal(paiseToRupees(r.summary.totalDebitPaise), 202000);
  assert.equal(paiseToRupees(r.summary.totalCreditPaise), 50000);
  assert.equal(paiseToRupees(r.reconciliation.statementClosingPaise), -1002000);
  assert.equal(r.reconciliation.status, 'matched');
});

test('reads the totals a bank prints on its statement and compares them with the analysis', () => {
  const summaryTable = [
    'STATEMENT SUMMARY :-',
    'Opening Balance Dr Count Cr Count Debits Credits Closing Bal',
    '1,000.00 2 1 700.00 500.00 800.00'
  ].join('\n');
  const s = engine.extractBankStatedFigures(summaryTable);
  assert.equal(s.opening[0].value, 100000);
  assert.equal(s.debitCount[0].value, 2);
  assert.equal(s.creditCount[0].value, 1);
  assert.equal(s.totalDebit[0].value, 70000);
  assert.equal(s.totalCredit[0].value, 50000);
  assert.equal(s.closing[0].value, 80000);

  const inline = engine.extractBankStatedFigures('Page Total Opening Bal: 5,000.00 Withdrawls: 1,250.50 Deposits: 300.00\nCleared Balance : 4,049.50Cr');
  assert.equal(inline.opening[0].value, 500000);
  assert.equal(inline.totalDebit[0].value, 125050);
  assert.equal(inline.totalCredit[0].value, 30000);
  assert.equal(inline.closing[0].value, 404950);

  // Transaction rows are never read as summary figures
  assert.equal(engine.extractBankStatedFigures('01/04/2025 Closing balance transfer 100.00 900.00').closing.length, 0);

  const ours = { opening: 100000, closing: 80000, totalDebit: 70000, totalCredit: 50000, debitCount: 2, creditCount: 1 };
  assert.equal(engine.compareWithBankStated(s, ours).status, 'match');
  const off = engine.compareWithBankStated(s, { ...ours, totalDebit: 69000, closing: 81000 });
  assert.equal(off.status, 'differs');
  assert.equal(off.fields.filter(f => f.status === 'differs').map(f => f.key).sort().join(','), 'closing,totalDebit');
  assert.equal(engine.compareWithBankStated(engine.extractBankStatedFigures('no totals here'), ours).status, 'none');
});

test('a row corrected by the user is kept as entered and re-analysed', () => {
  const rows = [
    { date: '2025-04-01', description: 'OPENING CREDIT', debitPaise: 0, creditPaise: 100000, balancePaise: 100000 },
    { date: '2025-04-02', description: 'UPI PAYMENT', debitPaise: 0, creditPaise: 25000, balancePaise: 75000, userEdited: true },
    { date: '2025-04-03', description: 'SALARY', debitPaise: 0, creditPaise: 50000, balancePaise: 125000 }
  ];
  const r = analyzeTransactions(rows, { openingBalancePaise: 0 });
  const edited = r.transactions.find(t => t.userEdited);
  assert.equal(edited.creditPaise, 25000);
  assert.equal(edited.debitPaise, 0);
  assert.equal(r.metadata.continuityMismatches.length, 1);
  assert.equal(r.metadata.continuityMismatches[0].index, r.transactions.indexOf(edited));
});

test('narration fragments in the date or reference cell are given back to the narration', () => {
  const matrix = [
    ['Date', 'Transaction Id', 'Remarks', 'Withdrawal', 'Deposit', 'Balance'],
    ['', '', 'Opening Balance', '', '', '1,000.00'],
    ['01-04-2025 xyz@okbank', 'T1001', 'UPI/111/TEST SHOP', '100.00', '', '900.00'],
    ['02-04-2025', 'A123456 BY CASH', '', '', '500.00', '1,400.00'],
    ['AB 03-04-2025', 'T1003', 'NEFT/SAMPLE CO', '', '50.00', '1,450.00'],
    ['', '', 'Closing Balance', '', '', '1,450.00']
  ];
  const r = analyzeTransactions(normalizeMatrixToTransactions(matrix, {}));
  assert.equal(r.summary.totalTransactions, 3);
  assert.equal(r.reconciliation.status, 'matched');
  assert.equal(paiseToRupees(r.reconciliation.openingBalancePaise), 1000);
  const [a, b, c] = r.transactions;
  assert.equal(a.date, '2025-04-01');
  assert.match(a.description, /TEST SHOP xyz@okbank/);
  assert.equal(b.description, 'BY CASH');
  assert.equal(b.reference, 'A123456');
  assert.equal(c.date, '2025-04-03');
  assert.equal(r.metadata.warnings.filter(w => /Could not parse/.test(w)).length, 0);
});

test('bank name comes from the statement itself, not from UPI handles in narrations', () => {
  const text = [
    'Statement of account',
    'Name SAMPLE PERSON',
    'Address SAMPLE STREET',
    'Customer ID 000',
    'Period 01-04-2025 to 30-04-2025',
    '01-04-2025 UPI/111/SHOP@oksbi 10.00 990.00',
    'sbi/Pay',
    'BRANCH ADDRESS MICR IFSC',
    'SAMPLE MARKET 000000 BARB0SAMPLE',
    'www.bankofbaroda.bank.in'
  ].join('\n');
  assert.equal(engine.detectBankName(text), 'Bank of Baroda');
});
