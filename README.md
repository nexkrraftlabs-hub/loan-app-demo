# SRS Financial Solutions — Bank Statement Analyzer & Financial Services Platform

> **"Empowering peoples with Smart Financial Solutions"**

SRS Financial Solutions is a responsive, SEO-optimized fintech platform built around a decimal-safe Indian **Bank Statement Analyzer**, **Cash Flow Stability Analytics**, **Housing Loan & Loan Against Property Assistance**, **CMS-managed Public Content**, and a **Supabase-backed Admin Console**.

---

## Key Capabilities

### 1. Multi-Bank Statement Analyzer (`bank-statement.html`)
- **Supported Formats:** PDF (text-based, password-protected, and scanned/image PDFs via browser OCR with Tesseract.js), Excel (`.xlsx`, `.xls`), and CSV.
- **Privacy & Decryption:** Parsing, OCR, and PDF decryption run strictly in browser memory. PDF passwords are never persisted or transmitted.
- **Flexible Normalization (`assets/js/statement-engine.js`):** Dynamically maps varied Indian bank headers (`Txn Date`, `Value Date`, `Narration/Particulars/Remarks`, `Debit/Withdrawal`, `Credit/Deposit`, single `Amount` + `Dr/Cr`, signed amounts, Indian commas, `DD/MM/YYYY`, `DD-MMM-YYYY`, Excel serial dates).
- **Financial Analysis Modules (Decimal-Safe Integer Paise Arithmetic):**
  - **ACH / NACH Analysis:** Transaction counts, debit/credit totals, ACH returns, and ledger rows.
  - **Context-Aware Return Analysis:** Identifies `ACH RETURN`, `NACH RETURN`, `ECS RETURN`, `CHEQUE RETURN`, `RTN CHG`, and `INSUFFICIENT FUNDS` while excluding false merchant refunds (e.g., e-commerce order returns).
  - **ECH / ECS Analysis:** Count, debit/credit totals, and details.
  - **Self Transaction Analysis:** Distinguishes `confirmed` self-transfers from `probable` matches.
  - **Repeated Transaction Analysis:** Groups recurring EMIs, rent, SIPs, and utilities by normalized narration, amount, and cadence.
  - **Core Metrics:** Minimum Balance, Maximum Balance, Total Credit (with monthly totals), Total Debit (with monthly totals), Transaction Counts (`Credit`, `Debit`, `Other/Unclassified`).
  - **Average Bank Balance (ABB):** Daily Closing Balance carry-forward method across zero-transaction calendar days (with transparent fallback labeling if dates are incomplete).
  - **Balance Reconciliation:** Evaluates `Opening Balance + Total Credits - Total Debits = Expected Closing Balance`, reports exact discrepancy without altering transaction amounts, and flags extraction warnings or step mismatches.
  - **Cash Flow Stability:** Monthly credits/debits/net cash flow, surplus/deficit indicators, averages, credit/debit consistency, and daily balance trend charts.

### 2. Housing Loan & Financial Services (`housing-loans.html`, `index.html`)
- **Financial Work Services:** Bank Statement Analysis, Financial Documentation Assistance, Cash Flow Analysis, Loan Documentation Support, Housing Loan Assistance, Loan Against Property Assistance.
- **Housing Loan Services:** Dedicated cards and enquiry workflows for **Loan Against Property** (residential & commercial) and **Property Purchase Loan**.
- **Our Lending Partners:** 16 Indian banking & financial institution logos with editable partner count badge (`250+ Banking & Financial Partners`) and transparent relationship wording.
- **Categorized Knowledge Base (`faq.html`):** 28+ categorized FAQs with live search, category filters, and matching `FAQPage` JSON-LD structured data.
- **Lead Capture & Floating Channels:** Session-scoped centered Contact Enquiry Popup (with honeypot & timing spam protection) and persistent floating WhatsApp & Call buttons driven by `website_settings`.

### 3. Supabase Backend & Admin Console (`admin/`)
- **Authentication & Role Protection:** Supabase Auth (`email` + `password`) with `app_metadata.role = 'admin'` enforced via Row Level Security and client-side pre-render route guards (`admin/login.html`).
- **Private Statement Storage:** Optional consented raw statement files are stored in the private `statements` bucket (no public read access; admin downloads use 60-second signed URLs; configurable retention purge).
- **Admin Modules:** Dashboard KPIs & Trends, Statement Uploads & Retention Purge, Statement Analysis Summaries, Contact Leads CRM, Financial Services CMS, Housing Loans, Lending Partners, FAQs, Website Branding (with Supabase Storage logo/favicon uploads), Website Settings & Hero/SEO CMS, Admin Profile, Password/Security, and Activity Logs.

---

## Project Structure

```text
├── admin/                    # Protected Admin Console pages (login + 14 admin views)
├── assets/
│   ├── css/                  # style.css, dashboard.css, responsive.css
│   ├── images/banks/         # 16 Indian bank SVG logos
│   └── js/
│       ├── supabase-config.js
│       ├── supabase-client.js
│       ├── statement-engine.js
│       ├── statement-analyzer.js
│       ├── main.js
│       ├── admin.js
│       ├── dashboard.js
│       └── calculators.js
├── dashboard/                # Customer Portal pages
├── scripts/
│   └── build-env.mjs         # Generates assets/js/supabase-config.js from env
├── supabase/
│   └── migrations/           # Ordered SQL migrations (schema, storage, seed, security)
├── tests/                    # Automated Node unit & integration tests
├── bank-statement.html
├── housing-loans.html
├── index.html
├── faq.html
├── contact.html
├── robots.txt
└── sitemap.xml
```

---

## Environment Variables

Copy `.env.example` to `.env.local` (never commit `.env` or `.env.local`):

| Variable | Visibility | Purpose |
|---|---|---|
| `SUPABASE_URL` | Public | Your Supabase project URL (`https://<ref>.supabase.co`) |
| `SUPABASE_PUBLISHABLE_KEY` | Public | Supabase publishable key (`sb_publishable_...`) or `SUPABASE_ANON_KEY` for browser SDK |
| `SUPABASE_SERVICE_ROLE_KEY` | Secret (Server/CLI only) | Never expose in browser JS or commit to Git |
| `SUPABASE_DB_PASSWORD` | Secret (CLI only) | Database password for CLI/migrations |
| `SUPABASE_ACCESS_TOKEN` | Secret (CLI only) | Personal access token for `supabase` CLI / Management API |

Regenerate browser public config from `.env.local` or host environment variables:

```bash
npm run build:env
```

---

## Supabase Setup & Migrations

SQL migrations live in `supabase/migrations/`:

1. `202611290001_initial_schema.sql` — Tables (`profiles`, `contact_leads`, `statement_uploads`, `statement_analysis`, `website_settings`, `services`, `faqs`, `lending_partners`, `loan_applications`, `admin_activity_logs`), indexes, triggers, explicit grants, and RLS policies.
2. `202611290002_storage_and_retention.sql` — Private `statements` bucket, public-read `branding` bucket, storage object RLS policies, and `purge_expired_statement_records()` RPC.
3. `202611290003_seed_content.sql` — Default branding settings, 8 Financial Work & Housing Loan services, 28 FAQs across 9 categories, and 16 Indian lending partner institutions.
4. `202611290004_advisor_fixes.sql` — Hardens `private.handle_new_user()` schema isolation, FK indexes, and `initplan` RLS query performance.
5. `202611290005_sync_admin_profile_role.sql` — Syncs `auth.users.raw_app_meta_data->>'role'` changes to `public.profiles.role`.

To promote an admin user in Supabase Auth, set `app_metadata: { "role": "admin" }` via Supabase Auth Admin API or SQL on `auth.users` (never via `user_metadata`).

---

## Local Development, Testing & Deployment

### Run Automated Tests

```bash
npm test
```

### Run Locally

```bash
npm run serve
# or: python -m http.server 8000
```

Open `http://localhost:8000/` in your browser.

### Static / Vercel / GitHub Pages Deployment

1. Configure `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (if regenerating `assets/js/supabase-config.js` in CI via `npm run build:env`).
2. Serve the repository root as static files (no server-side secrets required in production frontend).
3. Update canonical URLs in HTML `<link rel="canonical">`, `robots.txt`, and `sitemap.xml` if deploying under a custom domain.
