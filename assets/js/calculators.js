/**
 * SRS Financial Solutions — Financial Calculators Engine
 * EMI Calculator, Fixed Deposit (FD) Calculator, and Loan Eligibility (FOIR) Calculator
 * (SIP & GST calculators removed per platform specification)
 */

let emiDonutChart = null;

document.addEventListener('DOMContentLoaded', () => {
  initEMICalculator();
  initFDCalculator();
  initEligibilityCalculator();
});

function initEMICalculator() {
  const amountSlider = document.getElementById('emiAmountSlider');
  const amountInput = document.getElementById('emiAmountInput');
  const rateSlider = document.getElementById('emiRateSlider');
  const rateInput = document.getElementById('emiRateInput');
  const tenureSlider = document.getElementById('emiTenureSlider');
  const tenureInput = document.getElementById('emiTenureInput');
  if (!amountSlider) return;

  const bindPair = (slider, input) => {
    slider.addEventListener('input', () => { input.value = slider.value; calculateEMI(); });
    input.addEventListener('input', () => { slider.value = input.value; calculateEMI(); });
  };
  bindPair(amountSlider, amountInput);
  bindPair(rateSlider, rateInput);
  bindPair(tenureSlider, tenureInput);
  calculateEMI();
}

function calculateEMI() {
  const p = parseFloat(document.getElementById('emiAmountSlider')?.value || 1000000);
  const annualRate = parseFloat(document.getElementById('emiRateSlider')?.value || 10.5);
  const years = parseFloat(document.getElementById('emiTenureSlider')?.value || 5);

  const r = (annualRate / 12) / 100;
  const n = years * 12;
  const emi = r > 0 ? Math.round((p * r * Math.pow(1 + r, n)) / (Math.pow(1 + r, n) - 1)) : Math.round(p / n);
  const totalPayment = emi * n;
  const totalInterest = totalPayment - p;

  const setText = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
  setText('emiMonthlyVal', `₹ ${emi.toLocaleString('en-IN')}`);
  setText('emiTotalInterestVal', `₹ ${totalInterest.toLocaleString('en-IN')}`);
  setText('emiTotalPaymentVal', `₹ ${totalPayment.toLocaleString('en-IN')}`);
  setText('emiPrincipalVal', `₹ ${p.toLocaleString('en-IN')}`);

  updateEMIChart(p, totalInterest);
  renderAmortizationSchedule(p, annualRate, years, emi);
}

function updateEMIChart(principal, interest) {
  const ctx = document.getElementById('emiChartCanvas')?.getContext('2d');
  if (!ctx || typeof Chart === 'undefined') return;
  if (emiDonutChart) emiDonutChart.destroy();
  emiDonutChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: ['Principal Amount', 'Total Interest'],
      datasets: [{ data: [principal, interest], backgroundColor: ['#059669', '#0F2544'], borderWidth: 2, borderColor: '#FFFFFF' }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '72%',
      plugins: {
        legend: { position: 'bottom', labels: { boxWidth: 12, font: { family: 'Inter', weight: '600' } } },
        tooltip: { callbacks: { label: (ctx) => `${ctx.label}: ₹ ${Number(ctx.raw).toLocaleString('en-IN')}` } }
      }
    }
  });
}

function renderAmortizationSchedule(principal, annualRate, years, emi) {
  const tbody = document.getElementById('amortizationTableBody');
  if (!tbody) return;
  let balance = principal;
  const monthlyRate = (annualRate / 12) / 100;
  let rowsHtml = '';
  for (let year = 1; year <= years; year++) {
    let yearInterest = 0;
    let yearPrincipal = 0;
    for (let month = 1; month <= 12; month++) {
      const interestPayment = balance * monthlyRate;
      const principalPayment = emi - interestPayment;
      yearInterest += interestPayment;
      yearPrincipal += principalPayment;
      balance = Math.max(0, balance - principalPayment);
    }
    rowsHtml += `
      <tr>
        <td class="fw-bold">Year ${year}</td>
        <td class="text-success fw-semibold">₹ ${Math.round(yearPrincipal).toLocaleString('en-IN')}</td>
        <td class="text-danger fw-semibold">₹ ${Math.round(yearInterest).toLocaleString('en-IN')}</td>
        <td class="fw-bold">₹ ${(emi * 12).toLocaleString('en-IN')}</td>
        <td class="text-muted">₹ ${Math.round(balance).toLocaleString('en-IN')}</td>
      </tr>
    `;
  }
  tbody.innerHTML = rowsHtml;
}

function initFDCalculator() {
  const amountSlider = document.getElementById('fdAmountSlider');
  const amountInput = document.getElementById('fdAmountInput');
  const rateSlider = document.getElementById('fdRateSlider');
  const rateInput = document.getElementById('fdRateInput');
  const tenureSlider = document.getElementById('fdTenureSlider');
  const tenureInput = document.getElementById('fdTenureInput');
  if (!amountSlider) return;

  const bind = (s, i) => {
    s.addEventListener('input', () => { i.value = s.value; calculateFD(); });
    i.addEventListener('input', () => { s.value = i.value; calculateFD(); });
  };
  bind(amountSlider, amountInput);
  bind(rateSlider, rateInput);
  bind(tenureSlider, tenureInput);
  calculateFD();
}

function calculateFD() {
  const p = parseFloat(document.getElementById('fdAmountSlider')?.value || 200000);
  const r = parseFloat(document.getElementById('fdRateSlider')?.value || 7.25) / 100;
  const t = parseFloat(document.getElementById('fdTenureSlider')?.value || 3);
  const n = 4;
  const maturity = Math.round(p * Math.pow(1 + (r / n), n * t));
  const interestEarned = maturity - p;

  const setText = (id, txt) => { const el = document.getElementById(id); if (el) el.textContent = txt; };
  setText('fdInvestedVal', `₹ ${p.toLocaleString('en-IN')}`);
  setText('fdInterestVal', `₹ ${interestEarned.toLocaleString('en-IN')}`);
  setText('fdMaturityVal', `₹ ${maturity.toLocaleString('en-IN')}`);
}

function initEligibilityCalculator() {
  const incomeInput = document.getElementById('eligIncome');
  const obligationsInput = document.getElementById('eligObligations');
  const rateInput = document.getElementById('eligRate');
  const tenureInput = document.getElementById('eligTenure');
  if (!incomeInput) return;

  const runEligibility = () => {
    const income = parseFloat(incomeInput.value) || 75000;
    const existingEMI = parseFloat(obligationsInput.value) || 12000;
    const rate = parseFloat(rateInput.value) || 10.5;
    const years = parseFloat(tenureInput.value) || 5;
    const maxAllowableEMI = Math.max(0, (income * 0.50) - existingEMI);
    const r = (rate / 12) / 100;
    const n = years * 12;
    const maxLoan = r > 0 ? Math.round((maxAllowableEMI * (Math.pow(1 + r, n) - 1)) / (r * Math.pow(1 + r, n))) : 0;

    const maxLoanEl = document.getElementById('eligMaxLoanVal');
    const maxEmiEl = document.getElementById('eligMaxEmiVal');
    if (maxLoanEl) maxLoanEl.textContent = `₹ ${maxLoan.toLocaleString('en-IN')}`;
    if (maxEmiEl) maxEmiEl.textContent = `₹ ${Math.round(maxAllowableEMI).toLocaleString('en-IN')}/month`;
  };

  [incomeInput, obligationsInput, rateInput, tenureInput].forEach(el => {
    if (el) el.addEventListener('input', runEligibility);
  });
  runEligibility();
}
