-- ============================================================================
-- SRS Financial Solutions — Initial Content Seed (Settings, Services, FAQs, Partners)
-- Migration: 202611290003_seed_content.sql
-- ============================================================================

-- 1. Website Settings (preserving existing SRS Financial Solutions brand & contacts)
insert into public.website_settings (
  id,
  website_name,
  tagline,
  website_description,
  logo_url,
  favicon_url,
  primary_color,
  secondary_color,
  accent_color,
  contact_number,
  whatsapp_number,
  business_email,
  support_email,
  office_address,
  footer_text,
  disclaimer_text,
  social_links,
  hero_heading,
  hero_description,
  hero_cta_primary_text,
  hero_cta_primary_url,
  hero_cta_secondary_text,
  hero_cta_secondary_url,
  partner_count_label,
  partner_disclaimer,
  seo_title,
  seo_description,
  statement_retention_days,
  show_contact_popup,
  popup_delay_ms
)
values (
  1,
  'SRS Financial Solutions',
  'Empowering peoples with Smart Financial Solutions',
  'Professional Indian Bank Statement Analyzer, Cash Flow Stability Analytics, Housing Loan Assistance, and Financial Documentation Support platform headquartered in Gomti Nagar, Lucknow.',
  'assets/images/logo.png',
  'assets/images/favicon.png',
  '#0F2544',
  '#1D4ED8',
  '#059669',
  '+91 94520 00000',
  '+91 94520 00000',
  'contact@srsfinancial.in',
  'support@srsfinancial.in',
  '1st Floor D90, Avanta Tower, Vibhuti Khand, Gomti Nagar, Lucknow, Uttar Pradesh 226010, IN',
  '© 2025-2026 SRS Financial Solutions. Lucknow, Uttar Pradesh. All rights reserved.',
  'SRS Financial Solutions provides bank statement analytics, financial documentation support, and loan assistance. Displayed financial institution names represent banks and NBFCs we work with or support for statement parsing and loan facilitation, and do not imply formal endorsement or guaranteed loan sanction.',
  jsonb_build_object(
    'linkedin', 'https://www.linkedin.com/company/srs-financial-solutions',
    'bing_maps', 'https://www.bing.com/maps?where=1st+Floor+D90%2CAvanta+Tower%2CVibhuti+khand%2CGomti+Nagar+Lucknow+226010+Uttar+Pradesh+IN&trk=org-locations_url'
  ),
  'Accurate Bank Statement Analysis & Smart Lending Solutions.',
  'Analyze multi-bank PDF, Excel, and CSV statements with decimal-safe ACH, ECS, return, ABB daily closing balance, cash flow stability, and reconciliation checks — plus expert Housing Loan and business funding support.',
  'Analyze Bank Statement',
  'bank-statement.html',
  'Explore Housing Loans',
  'housing-loans.html',
  '250+ Banking & Financial Partners',
  'Banks & Financial Institutions We Work With / Support',
  'Bank Statement Analyzer & Financial Services | SRS Financial Solutions',
  'Analyze Indian bank statements (PDF, Excel, CSV) for ABB, ACH, ECS, return checks, cash flow stability, and reconciliation. Explore Loan Against Property and Property Purchase Loan assistance.',
  30,
  true,
  4500
)
on conflict (id) do nothing;

-- 2. Financial Work & Housing Loan Services
insert into public.services (slug, title, category, short_description, full_description, benefits, icon_class, cta_label, meta_json, display_order, is_active)
values
  (
    'bank-statement-analysis',
    'Bank Statement Analysis',
    'financial_work',
    'Multi-bank PDF, Excel, and CSV parsing with decimal-safe ACH, ECS, Return, Self-Transfer, ABB, and reconciliation accuracy.',
    'Comprehensive Indian bank statement parsing supporting password-protected PDFs, OCR fallback for scanned statements, daily closing balance Average Bank Balance (ABB), and full credit-debit reconciliation.',
    '["Decimal-safe integer paise calculation engine", "Daily closing balance ABB methodology", "ACH, NACH, ECS & Cheque Return identification", "Opening-to-closing reconciliation checks"]'::jsonb,
    'fa-solid fa-file-invoice-dollar',
    'Launch Analyzer',
    '{"href":"bank-statement.html"}'::jsonb,
    1,
    true
  ),
  (
    'financial-documentation-assistance',
    'Financial Documentation Assistance',
    'financial_work',
    'Structured preparation and verification of KYC, ITR, GST, and banking dossiers for smooth institutional underwriting.',
    'Dedicated documentation review ensuring your bank statements, financial ratios, tax filings, and business registration papers meet lender underwriting standards before submission.',
    '["Pre-submission bank statement & KYC audit", "Reduced credit query turnaround time", "Checklist tailored for salaried and MSME applicants"]'::jsonb,
    'fa-solid fa-folder-open',
    'Request Assistance',
    '{"service":"Financial Documentation Assistance"}'::jsonb,
    2,
    true
  ),
  (
    'cash-flow-analysis',
    'Cash Flow Analysis',
    'financial_work',
    'Transparent monthly inflow vs outflow trends, net surplus/deficit tracking, and credit-debit consistency evaluation.',
    'Evaluate business and personal banking liquidity with monthly credit/debit totals, net cash flow trends, minimum/maximum balance tracking, and repeated payment grouping.',
    '["Monthly credit & debit trend charts", "Credit & debit consistency metrics", "Recurring EMI and obligation mapping"]'::jsonb,
    'fa-solid fa-chart-line',
    'Analyze Cash Flow',
    '{"href":"bank-statement.html#cashFlowStabilitySection"}'::jsonb,
    3,
    true
  ),
  (
    'loan-documentation-support',
    'Loan Documentation Support',
    'financial_work',
    'End-to-end file compilation, eligibility assessment, and multi-lender coordination for unsecured, working capital, and term loans.',
    'From initial FOIR and ABB review to bank coordination and sanction follow-up, our team streamlines documentation across public, private, and NBFC lending desks.',
    '["Single-window file compilation", "Transparent lender requirement checklists", "Guided support from application to disbursal"]'::jsonb,
    'fa-solid fa-file-signature',
    'Get Loan Support',
    '{"service":"Loan Documentation Support"}'::jsonb,
    4,
    true
  ),
  (
    'housing-loan-assistance',
    'Housing Loan Assistance',
    'financial_work',
    'Expert facilitation for residential property purchase, construction, and home loan balance transfer enquiries.',
    'Personalized guidance to evaluate home loan documentation, property legal/technical readiness, and bank submission requirements without misleading guarantees.',
    '["Home purchase & balance transfer support", "Clear eligibility and FOIR calculation", "Coordination with major housing finance lenders"]'::jsonb,
    'fa-solid fa-house-chimney',
    'Explore Housing Loans',
    '{"href":"housing-loans.html"}'::jsonb,
    5,
    true
  ),
  (
    'loan-against-property-assistance',
    'Loan Against Property Assistance',
    'financial_work',
    'Unlock long-tenure capital against residential or commercial properties with transparent documentation guidance.',
    'Structured Loan Against Property (LAP) assistance for business expansion, debt consolidation, or working capital using self-occupied or rented residential and commercial assets.',
    '["Residential & commercial property support", "Cash-flow and ABB backed file preparation", "Transparent process with zero hidden fees"]'::jsonb,
    'fa-solid fa-building-shield',
    'Enquire for LAP',
    '{"href":"housing-loans.html#lap-section"}'::jsonb,
    6,
    true
  ),
  (
    'loan-against-property',
    'Loan Against Property (LAP)',
    'housing_loan',
    'Mortgage-backed financing against residential or commercial property to fund business expansion, working capital, or major personal needs.',
    'Loan Against Property lets property owners leverage residential houses, flats, or commercial offices/shops as collateral for structured long-term financing subject to lender valuation and income eligibility.',
    '["Financing against residential & commercial property", "Structured repayment tenures subject to bank norms", "Bank statement & cash-flow guided eligibility review", "Dedicated property & legal documentation assistance"]'::jsonb,
    'fa-solid fa-building-lock',
    'Enquire for Loan Against Property',
    '{"subtypes":["Loan against residential property","Loan against commercial property","Property-based financing enquiry","Eligibility assessment"]}'::jsonb,
    1,
    true
  ),
  (
    'property-purchase-loan',
    'Property Purchase Loan',
    'housing_loan',
    'Dedicated home purchase financing support for ready-to-move apartments, under-construction homes, and resale residential properties.',
    'Property Purchase Loan assistance helps salaried and self-employed buyers organize income, bank statement ABB, and property title documentation when applying for a home loan with banks and HFCs.',
    '["Home purchase & residential property financing", "New builder & resale residential property support", "Income, FOIR & bank statement readiness review", "Guidance on sanction letter & disbursement stages"]'::jsonb,
    'fa-solid fa-house-circle-check',
    'Enquire for Property Purchase Loan',
    '{"subtypes":["Home purchase loan","Residential property financing","New property purchase enquiry","Home loan assistance"]}'::jsonb,
    2,
    true
  )
on conflict (slug) do nothing;

-- 3. Comprehensive 27 FAQs Across All 9 Required Categories
insert into public.faqs (category, question, answer, display_order, is_active)
select v.category, v.question, v.answer, v.display_order, true
from (values
  -- Category 1: Bank Statement Analyzer (3)
  ('Bank Statement Analyzer', 'Which Indian banks does the SRS Bank Statement Analyzer support?', 'Our flexible header-detection and normalization engine supports statements from major Indian public sector, private, and small finance banks including SBI, HDFC Bank, ICICI Bank, Axis Bank, Kotak Mahindra Bank, PNB, Bank of Baroda, Canara Bank, Union Bank, IDFC FIRST, Federal Bank, IndusInd Bank, and Yes Bank, without relying on a single rigid template.', 1),
  ('Bank Statement Analyzer', 'What file formats can I analyze in the Bank Statement Analyzer?', 'You can upload PDF (text-based as well as scanned/image PDFs via OCR fallback), Microsoft Excel (.xlsx and .xls), and CSV bank statement exports. Unrecognized or corrupted files are explicitly flagged instead of showing fabricated results.', 2),
  ('Bank Statement Analyzer', 'Does the analyzer support different column names and Indian date formats?', 'Yes. The parser dynamically maps variations such as Txn Date, Value Date, Narration/Particulars/Remarks, Chq/Ref No, Withdrawal/Debit, Deposit/Credit, single signed Amount + Dr/Cr columns, and Indian date formats including DD/MM/YYYY, DD-MMM-YYYY, YYYY-MM-DD, and Excel serial dates.', 3),

  -- Category 2: Bank Statement Upload (3)
  ('Bank Statement Upload', 'How do I analyze a password-protected bank statement PDF?', 'When you upload an encrypted PDF bank statement, the analyzer automatically detects the lock and displays a secure password prompt. Enter your document password (commonly your Customer ID, DOB, or PAN pattern as specified by your bank) to unlock and parse the statement directly in your browser.', 4),
  ('Bank Statement Upload', 'Is my bank statement PDF password ever saved or sent to any server?', 'No. Your PDF password is kept strictly in browser memory only during the decryption call, is wiped immediately after opening the PDF, and is never stored in cookies, localStorage, logs, or any Supabase database table.', 5),
  ('Bank Statement Upload', 'What happens if I upload a scanned or image-only bank statement PDF?', 'If the PDF contains little or no selectable text, our engine automatically runs client-side OCR (Optical Character Recognition) page by page with a live progress indicator, and clearly labels the extraction method and any low-confidence rows for your review.', 6),

  -- Category 3: Statement Security (3)
  ('Statement Security', 'Where does the bank statement parsing and calculation take place?', 'All file reading, PDF decryption, OCR, transaction normalization, and financial calculations execute 100% locally inside your web browser sandbox. Raw transaction rows are not uploaded to third-party services.', 7),
  ('Statement Security', 'When is a statement file stored in Supabase Storage?', 'A copy of your statement file is uploaded to our private, non-public Supabase Storage bucket only if you explicitly check the optional advisor-sharing consent box for loan evaluation. Without consent, only anonymized summary analytics metadata may be logged.', 8),
  ('Statement Security', 'How are stored statement files protected and how long are they retained?', 'Any consented statement file is placed in a private bucket inaccessible to public URLs. Only authenticated administrators can request short-lived signed URLs, and files automatically expire based on the configurable retention policy (default 30 days) with secure deletion controls.', 9),

  -- Category 4: Financial Analysis (4)
  ('Financial Analysis', 'How is Average Bank Balance (ABB) calculated?', 'ABB is calculated using the Daily Closing Balance method whenever transaction dates and running balances are available: for every calendar day in the statement period, the last closing balance of that day is carried forward across zero-transaction days and averaged across the full day count. We never calculate ABB by averaging transaction amounts.', 10),
  ('Financial Analysis', 'How does the analyzer identify bank returns vs normal merchant refunds?', 'Our return engine inspects transaction context and narration rules such as ACH RETURN, NACH RETURN, ECS RETURN, CHEQUE RETURN, RTN CHG, and INSUFFICIENT FUNDS. E-commerce or merchant refunds containing the word return (for example, Amazon return refund) are excluded from bank bounce counts.', 11),
  ('Financial Analysis', 'What is the Reconciliation Check in the statement report?', 'The calculation engine checks Opening Balance + Total Credits - Total Debits = Expected Closing Balance using decimal-safe integer paise arithmetic, and compares it against the statement closing balance. Any mismatch is transparently highlighted so you can review missed pages or extraction gaps.', 12),
  ('Financial Analysis', 'How does Self Transaction and Repeated Transaction analysis work?', 'Self-transfers look for own-account indicators (such as SELF, OWN ACCOUNT, SWEEP, MOD TRF, or matching account-holder cues) and distinguish confirmed matches from probable matches. Repeated transactions group recurring EMIs, rent, SIPs, or utilities by normalized description, amount, and cadence without unfairly flagging normal recurring payments as suspicious.', 13),

  -- Category 5: Cash Flow Stability (3)
  ('Cash Flow Stability', 'What metrics are included in the Cash Flow Stability section?', 'Cash Flow Stability summarizes monthly total credits, monthly total debits, net monthly cash flow (surplus or deficit), average monthly credits/debits, credit and debit consistency scores, and the observed balance trend across the uploaded statement months.', 14),
  ('Cash Flow Stability', 'Does a positive or negative cash flow month automatically label me eligible or ineligible?', 'No. A single bank statement only shows observed cash flow during that specific date window. We provide transparent numeric indicators without labeling any customer financially stable or unstable from one statement alone.', 15),
  ('Cash Flow Stability', 'Why are duplicate PDF headers and summary rows excluded from totals?', 'Multi-page bank PDFs repeat column headers and carry forward/brought forward rows on every page. Our parser filters out repeated headers, opening/closing balance lines, and subtotal rows so your credit, debit, and transaction counts are never inflated.', 16),

  -- Category 6: Housing Loan (3)
  ('Housing Loan', 'What housing loan services does SRS Financial Solutions assist with?', 'We assist individuals and business owners with two primary housing finance tracks: Property Purchase Loans (for buying new or resale residential homes) and Loan Against Property (mortgage financing against residential or commercial real estate).', 17),
  ('Housing Loan', 'Does SRS Financial Solutions guarantee loan approval or a fixed interest rate?', 'No. Final sanction, loan-to-value (LTV) ratio, tenure, and interest rates are solely determined by the underwriting policy, credit assessment, and property valuation of the respective bank or housing finance company.', 18),
  ('Housing Loan', 'How does Bank Statement Analysis help before applying for a Housing Loan?', 'Lenders review 6 to 12 months of bank statements for Average Bank Balance (ABB), salary or business inflow consistency, existing EMIs (FOIR), and zero ECS/NACH/cheque returns. Analyzing your statement early lets you identify gaps before submitting a formal file.', 19),

  -- Category 7: Loan Against Property (3)
  ('Loan Against Property', 'What types of properties are eligible for a Loan Against Property (LAP) enquiry?', 'You can submit enquiries for Loans Against Residential Property (self-occupied or rented houses/flats) as well as Loans Against Commercial Property (offices, shops, or commercial premises), subject to clear legal title and lender policy.', 20),
  ('Loan Against Property', 'Who can apply for a Loan Against Property?', 'Salaried professionals, self-employed professionals (doctors, CAs, architects), MSMEs, and business owners with verifiable income, tax filings, and banking cash flows can enquire for Loan Against Property assistance.', 21),
  ('Loan Against Property', 'What documents are typically reviewed in a Loan Against Property enquiry?', 'Commonly reviewed documents include KYC (PAN/Aadhaar), 6-12 months of bank statements, ITRs with computation/financials (for self-employed) or salary slips (for salaried), existing loan schedules, and property chain/title deeds.', 22),

  -- Category 8: Property Purchase Loan (3)
  ('Property Purchase Loan', 'Can I enquire for both ready-to-move and under-construction home purchase loans?', 'Yes. Our Property Purchase Loan assistance covers ready-to-move residential flats, under-construction properties from approved builders, resale residential units, and home loan balance transfer enquiries.', 23),
  ('Property Purchase Loan', 'How much down payment is generally required for a residential Property Purchase Loan?', 'Regulatory guidelines and bank LTV norms generally require a borrower contribution (margin/down payment) of 10% to 25% of the property agreement value depending on the loan slab and lender policy.', 24),
  ('Property Purchase Loan', 'Can co-applicants be added to improve Property Purchase Loan eligibility?', 'Yes, most banks and HFCs allow earning co-applicants (such as a spouse or immediate family member) so combined net income and bank statement cash flows are considered during eligibility assessment.', 25),

  -- Category 9: Contact and Support (3)
  ('Contact and Support', 'How can I contact SRS Financial Solutions directly for assistance?', 'You can submit an enquiry through the Contact page or popup modal, use the floating WhatsApp or Call buttons on any page, email contact@srsfinancial.in, or visit our Lucknow headquarters at 1st Floor D90, Avanta Tower, Vibhuti Khand, Gomti Nagar, Lucknow 226010.', 26),
  ('Contact and Support', 'Are there charges for using the online Bank Statement Analyzer tool?', 'No. Using the online Bank Statement Analyzer to inspect your PDF, CSV, or Excel statement and generate cash flow insights is free for visitors.', 27),
  ('Contact and Support', 'Can website administrators update FAQs, services, lending partners, and branding without coding?', 'Yes. Authenticated administrators can manage FAQs, services, housing loan cards, lending partner logos, contact numbers, and website branding directly through the secure Supabase-backed Admin Console.', 28)
) as v(category, question, answer, display_order)
where not exists (
  select 1 from public.faqs f where f.question = v.question
);

-- 4. Lending Partners (16 Indian Banks & Financial Institutions)
insert into public.lending_partners (name, short_name, category, logo_url, website_url, relationship_label, is_verified_partner, display_order, is_active)
select v.name, v.short_name, v.category, v.logo_url, v.website_url, 'Banks & Financial Institutions We Work With / Support', false, v.display_order, true
from (values
  ('State Bank of India', 'SBI', 'Public Sector Bank', 'assets/images/banks/sbi.svg', 'https://sbi.co.in', 1),
  ('HDFC Bank', 'HDFC', 'Private Sector Bank', 'assets/images/banks/hdfc.svg', 'https://www.hdfcbank.com', 2),
  ('ICICI Bank', 'ICICI', 'Private Sector Bank', 'assets/images/banks/icici.svg', 'https://www.icicibank.com', 3),
  ('Axis Bank', 'AXIS', 'Private Sector Bank', 'assets/images/banks/axis.svg', 'https://www.axisbank.com', 4),
  ('Kotak Mahindra Bank', 'KOTAK', 'Private Sector Bank', 'assets/images/banks/kotak.svg', 'https://www.kotak.com', 5),
  ('Punjab National Bank', 'PNB', 'Public Sector Bank', 'assets/images/banks/pnb.svg', 'https://www.pnbindia.in', 6),
  ('Bank of Baroda', 'BOB', 'Public Sector Bank', 'assets/images/banks/bob.svg', 'https://www.bankofbaroda.in', 7),
  ('Canara Bank', 'CANARA', 'Public Sector Bank', 'assets/images/banks/canara.svg', 'https://canarabank.com', 8),
  ('Union Bank of India', 'UNION', 'Public Sector Bank', 'assets/images/banks/union.svg', 'https://www.unionbankofindia.co.in', 9),
  ('Bank of India', 'BOI', 'Public Sector Bank', 'assets/images/banks/boi.svg', 'https://bankofindia.co.in', 10),
  ('Indian Bank', 'INDIAN BANK', 'Public Sector Bank', 'assets/images/banks/indian-bank.svg', 'https://www.indianbank.in', 11),
  ('IDFC FIRST Bank', 'IDFC FIRST', 'Private Sector Bank', 'assets/images/banks/idfc.svg', 'https://www.idfcfirstbank.com', 12),
  ('Federal Bank', 'FEDERAL', 'Private Sector Bank', 'assets/images/banks/federal.svg', 'https://www.federalbank.co.in', 13),
  ('IndusInd Bank', 'INDUSIND', 'Private Sector Bank', 'assets/images/banks/indusind.svg', 'https://www.indusind.com', 14),
  ('Yes Bank', 'YES BANK', 'Private Sector Bank', 'assets/images/banks/yesbank.svg', 'https://www.yesbank.in', 15),
  ('Bajaj Finserv', 'BAJAJ FINSERV', 'NBFC', 'assets/images/banks/bajaj.svg', 'https://www.bajajfinserv.in', 16)
) as v(name, short_name, category, logo_url, website_url, display_order)
where not exists (
  select 1 from public.lending_partners p where p.name = v.name
);
