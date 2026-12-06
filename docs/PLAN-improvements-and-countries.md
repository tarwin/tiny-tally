# Plan: bug fixes, architecture, and country support

This plan tracks the work needed to fix bugs in the current codebase, clean up how countries plug into Tiny Tally, finish the five Alpha countries, and prepare for adding new countries. Sections are numbered so we can refer to items directly (for example, `1.2` or `4.1.2`) as we work through them.

---

## 1. Bug fixes and leaks across existing countries

Small, self-contained fixes that remove active accounting bugs and AU-centric leaks. Do these first before any larger refactor.

### 1.1 Fix UK VAT settlement categories on the balance sheet and return payment flow

**Problem:**
- `backend/ledger.ts` (line 69) maps `class === 'tax'` categories to the tax liability account only when the category name matches `/gst|bas|sales tax/i`. Everything else lands in an asset group called `Tax paid in advance`. UK books seed `VAT Payment` and `VAT Refund`, which miss that regex, so paying HMRC leaves the VAT liability climbing while building a fake asset.
- `src/views/TaxReturn.vue` (line 341) searches `/gst|bas/i` when picking the category for "Record payment to HMRC", so UK books rely on a fallback that can pick `Income Tax Payment` if categories were renamed or reordered.

**Changes:**
- Add a schema migration (or use `categories.report_line`) with an explicit marker such as `'indirect-tax-settlement'` for indirect-tax payment and refund categories, matching how `'estimated-tax'` already marks income-tax instalments.
- Backfill existing files in the migration: set `report_line = 'indirect-tax-settlement'` on `class = 'tax'` categories matching `gst|bas|vat|sales tax`.
- Seed that marker in `src/shared/countries.ts` for every country's `taxPayment` and `taxRefund` categories.
- Update `backend/ledger.ts` and `src/views/TaxReturn.vue` to check `report_line === 'indirect-tax-settlement'` instead of regexing names.

**Verification:**
- Add a test in `tests/canadaUk.test.ts` that creates a UK VAT sale, records a payment under `VAT Payment`, and asserts the Balance Sheet VAT liability drops to zero with no `Tax paid in advance` asset.

### 1.2 Fix tax holding accounts in the balance sheet, cash flow, and payment pickers

**Problem:**
- Holding accounts (`accounts.holds` set to `'client-wht'` for NZ/India or `'no-abn'` for AU) are excluded from cash on `src/views/Dashboard.vue` (line 38), `src/views/InvoiceView.vue` (line 218), and `src/views/Assets.vue` (line 197).
- They are not handled in three other places:
  1. `backend/ledger.ts` (lines 55 to 63) puts holding accounts under `Bank and cash` as assets. Australian `no-abn` withholding is money owed to the ATO, so it shows as a negative bank asset instead of a tax liability.
  2. `backend/reports.ts` (`cashFlow`, lines 152 to 164) sums `entries` across all accounts, so client-withheld tax inflates operating cash and closing cash.
  3. `src/views/TaxReturn.vue` (line 322) populates `payAccounts` with `!a.archived` without filtering `!a.holds`, so a user can pick a tax holding account when recording a return payment.

**Changes:**
- In `backend/ledger.ts`, read `a.holds` from `accounts`:
  - `holds === 'client-wht'` maps to `type: 'asset'`, `group: 'Tax paid in advance'`.
  - `holds === 'no-abn'` maps to `type: 'liability'`, `group: 'Tax'`.
- In `backend/reports.ts` (`cashFlow`), restrict `cashOn`, `started`, and the `ledger_cash` operating/investing/financing queries to real money accounts (`accounts.holds IS NULL`), and ensure opening + net movements = closing still holds identically.
- In `src/views/TaxReturn.vue` (`openPay`), filter `!a.archived && !a.holds`. Also check `src/components/EntryEditor.vue` and any other account pickers so holding accounts only appear where intended.

**Verification:**
- Extend `tests/auNz.test.ts` and `tests/cashflow.test.ts` to test NZ client-withheld tax and AU no-ABN withholding on both Balance Sheet and Cash Flow.

### 1.3 Log the `assets` table in the change log

**Problem:**
- `backend/changelog.ts` (lines 12 to 16) lists 21 tables in `LOGGED`, including `trips`, `tax_rates`, and `entry_splits`, but omits `assets`. Creating, editing, or selling an asset writes nothing to `change_log`.

**Changes:**
- Add `'assets'` to `LOGGED` in `backend/changelog.ts`.
- Add human-readable formatting for `assets` rows in `src/lib/changeLog.ts` so Activity renders asset changes cleanly.
- Because `installChangeLog` rebuilds triggers on every file open, no SQLite schema migration is required.

**Verification:**
- Add a test in `tests/assets.test.ts` verifying that `saveAsset`, `sellAsset`, and `deleteAsset` produce `change_log` entries.

### 1.4 Fix default accounting basis per country when seeding books

**Problem:**
- `backend/seed.ts` (line 28) hardcodes `meta.run('tax_basis', 'cash')` for every country.
- India and Canada are accrual-only (`accrualOnly: true`), and UK standard VAT is accrual (the Cash Accounting Scheme is opt-in). New UK books start on cash basis and `src/views/Reports.vue` (line 203) fetches the headline VAT summary using `books.taxBasis`.

**Changes:**
- Add `defaultBasis: 'cash' | 'accrual'` to `CountryTax` in `src/shared/countries.ts`: `'cash'` for AU, NZ, US; `'accrual'` for GB, CA, IN.
- Use `profile.tax?.defaultBasis ?? 'cash'` in `backend/seed.ts`.
- In `src/views/Reports.vue`, force `'accrual'` when `tax.value?.accrualOnly` is true, matching `src/views/TaxReturn.vue` (line 92).

**Verification:**
- Add assertions in `tests/countries.test.ts` and `tests/canadaUk.test.ts` that newly seeded UK, CA, and IN books start on `'accrual'`.

### 1.5 Clean up country copy leaks and small UI bugs

**Changes:**
- `src/views/BalanceSheet.vue` (lines 18 to 28): add the `'nz-gst'` case ("GST is what you've collected less what you've claimed and paid IRD.") instead of falling through to the US `"paid the state"` copy. Better yet, read this from the country profile in `2.1`.
- `src/views/Reports.vue` (line 210): replace hardcoded `` `GST so far: ${period.label}` `` with `` `${tax?.name ?? 'GST'} so far: ${period.label}` ``.
- `src/views/TaxReturn.vue` (line 599): replace hardcoded `No GST transactions in this period.` with `` `No ${taxName} transactions in this period.` ``.
- `src/views/Welcome.vue`:
  - Lines 81 to 86: when `country` changes to `'IN'`, pre-fill `taxRate.value` from `ratePercent(COUNTRIES[c].tax.defaultRatePpm)` (`'18'`), and clear it for `'US'` where there is no default.
  - Line 137: change `askRate && !ppm` to `askRate && ppm === null` so `0%` is accepted when valid (or require `> 0` only where a zero rate makes no sense, with an explicit message).
  - Line 175: fix typo `"live in their own file and is separate"` to `"live in their own file and are separate"`.
- `src/App.vue` (lines 83 to 108): merge or rename the second sidebar section so there are not two sections with `id: 'books'` and `title: 'Books'` (for example, `id: 'tools'`, `title: 'Tools'` or `'File'`).

### 1.6 Fix non-2-decimal currency assumptions

**Problem:**
- `src/shared/currency.ts` and `src/lib/money.ts` already support 0-decimal (JPY, KRW, VND) and 3-decimal (BHD, KWD, OMR) currencies, but three places still assume 2 decimals:
  - `src/lib/import/parse.ts` (lines 87 to 99): `parseAmount` hardcodes `* 100` and 2-digit fractions. Importing a JPY statement turns `1500` into `150000` minor units.
  - `src/shared/csv.ts` (line 18): `csvMoney` hardcodes `(minor / 100).toFixed(2)`.
  - `backend/invoices.ts` (line 266): `const money = (c: number) => (c / 100).toFixed(2)` formats backend validation errors.

**Changes:**
- Add an optional `digits = 2` parameter to `parseAmount(raw, digits)` and `csvMoney(minor, digits)` (using `currencyDigits(currency)` from `src/shared/currency.ts`).
- Thread the books' currency (or document currency) into callers in `src/lib/import/{csvImport,ofx,iif,qboReport,qbm}.ts`, `src/lib/csv.ts`, and `backend/invoices.ts`.
- Keep defaults at `2` so existing tests and callers keep working while every currency-aware path uses `currencyDigits`.

**Verification:**
- Add unit tests in `tests/money.test.ts` and `tests/csv.test.ts` covering 0-decimal (JPY), 2-decimal (AUD), and 3-decimal (KWD) parsing and formatting.

### 1.7 Deduplicate `abnError` and unify tax ID validation

**Problem:**
- `abnError` is implemented twice, with slightly different error messages, in `src/shared/countries.ts` (line 106) and `backend/entries.ts` (line 441).

**Changes:**
- Export `abnError` from `src/shared/countries.ts` (or a dedicated `src/shared/au.ts` once `2.1` lands) and import it in `backend/entries.ts`.
- Update `tests/auNz.test.ts` if the wording changes.

---

## 2. Core architecture refactors

Right now there are 148 `country ===` / `country !==` checks spread across 35 files. Doing this refactor before expanding Alpha countries prevents every new feature or country from duplicating logic across the app.

### 2.1 Consolidate country behavior into country modules

**Goal:** Turn `src/shared/countries.ts` from a growing grab-bag into an index over per-country modules (`src/shared/countries/au.ts`, `nz.ts`, `us.ts`, `in.ts`, `ca.ts`, `gb.ts`, plus `generic.ts` in `2.6`), paired with backend handlers where SQL is needed (`backend/countries/`).

**What moves into the shared `CountryProfile` contract:**
- **Identity & formatting:** `code`, `name`, `currency`, `fiscalYearStart`, `dateOrder`, `paperSize`, `distanceUnit` (`'mi' | 'km'`).
- **Subdivisions (regions):** optional `{ label: 'State' | 'Province or territory', options, check, homeHelp }`, replacing the three separate `v-if="books.country === 'US' | 'IN' | 'CA'"` blocks in `src/views/Settings.vue`, `src/views/Welcome.vue`, and `src/views/Contacts.vue`.
- **Tax IDs:**
  - Business tax ID (`taxId`: label, placeholder, check, format).
  - Contact tax ID rules (`contactTaxId` for customers and vendors separately: label, placeholder, check, format, whether shown on invoices).
- **Indirect tax (`CountryTax`):**
  - `defaultBasis: 'cash' | 'accrual'`, `accrualOnly`.
  - `authority` name and `balanceSheetNote`.
  - `dueDate(from, to, settings)` and holiday calendar hooks.
  - `registrationThreshold`: `{ amount, window: '12m' | '4q', noticeDays, label }` (replacing the AU/NZ-only check in `backend/auNzTax.ts`).
  - `returnKind` and `reports` metadata (replacing the country-specific tile lists in `src/views/Reports.vue`).
- **Capabilities object (`features`):**
  - `incomeReturn`: `'schedule-c' | 'au-p8' | 'nz-ir10' | 'uk-sa103' | 'ca-t2125' | null`
  - `mileage`: boolean
  - `assets`: boolean
  - `withholding`: `'client' | 'supplier-no-abn' | null`
  - `contractorReport`: `'1099-nec' | 'tpar' | 't4a' | null`
  - `estimatedTax`: `'1040-es' | 'payg' | 'provisional' | null`

**Changes:**
- Introduce the module structure and migrate one view/backend module at a time, keeping all 218 tests passing at each commit.
- Target reducing direct `country ===` checks outside `src/shared/countries/` and `backend/countries/` to near zero.

### 2.2 Separate internal tax semantics from country display labels

**Problem:**
- `src/shared/tax.ts` uses `'GST'` as the stored `tax_code` for standard-rated VAT in the UK, GST/HST in Canada, and GST in India, then rewrites the label at render time (`codeLabels`).
- In `backend/reports.ts` (`gstByRate`, line 716), SQL queries filter `WHERE tax_code = 'GST'`.
- Adding reverse charge, reduced rates, or EU VAT will overload these AU-era code strings further.

**Changes:**
- Add semantic metadata on `TaxCodeInfo` in `src/shared/tax.ts`:
  - `role`: `'standard' | 'zero' | 'exempt' | 'outside-scope' | 'capital' | 'reverse-charge' | 'non-reportable'`
  - `claimablePct`: default `100` (used in `3.3` for 50% meals ITC and similar rules)
  - `selfAssessed`: boolean (for reverse-charge purchases where tax is both output and input tax)
- Keep existing stored codes (`GST`, `FRE`, `EXP`, `CAP`, `INP`, `NTR`, `TAX`, `NON`, `ZER`, `EXE`, `OOS`) backward-compatible for existing `.tally` files, or introduce clean country-scoped codes like `VAT`, `RC` (reverse charge), `EXM` with a migration only if needed. Checking `role` instead of literal `'GST'` in SQL/JS avoids breaking existing files while decoupling the logic.

### 2.3 Generalize dashboard deadlines and registration threshold alerts

**Problem:**
- `backend/auNzTax.ts` (`deadlines` and `gstThreshold`) only runs for AU and NZ.
- `src/views/Dashboard.vue` calls `api.deadlines` only for AU/NZ and `api.estimatedTaxReport` separately for US.
- UK, Canada, and India get zero dashboard deadline reminders and zero registration threshold warnings.

**Changes:**
- Create `backend/deadlines.ts` that asks the country module for:
  1. Unlodged indirect-tax returns whose due date is within the reminder window (supporting AU BAS, NZ GST, UK VAT month + 7 days, CA GST/HST NETFILE dates, IN GSTR-1 on the 11th and GSTR-3B on the 20th, US sales tax).
  2. Income-tax instalments (US 1040-ES, AU PAYG, NZ provisional tax, and later UK Payments on Account / CA instalments).
  3. Annual contractor reports (US 1099-NEC Jan 31, AU TPAR Aug 28, later CA T4A Feb 28).
- Create `backend/thresholds.ts` supporting both rolling 12-month windows (AU $75k, NZ $60k, UK £90k, IN ₹20L) and rolling 4-quarter windows (CA $30k).
- Simplify `src/views/Dashboard.vue` to call a single `api.deadlines` and `api.taxThreshold` for every country.

### 2.4 Unify the year-end pack

**Problem:**
- `src/views/TaxPack.vue` (US) and `src/views/YearEnd.vue` (AU/NZ) duplicate folder picking, CSV bundle writing, printing, year selector logic, and layout.

**Changes:**
- Build one `src/views/YearEndPack.vue` driven by a list of country-registered sections (each providing a preview component or table spec plus one or more CSV generators).
- Migrate US (`Schedule C`, `1099-NEC`, `Estimated tax`, `Sales tax`, `Mileage`, `Assets`, `Transactions`) and AU/NZ (`P8 / IR10`, `PAYG / Provisional`, `TPAR`, `Client WHT`, `Trips`, `Assets`, `Transactions`) onto it.
- Future countries (UK SA103, Canada T2125, India 44ADA/TDS) just register their sections.

### 2.5 Automatic pre-migration backup for `.tally` files

**Problem:**
- `backend/db.ts` (`migrate`, lines 177 to 191) upgrades a user's SQLite file in place. A bad migration on real books could corrupt data or leave a user unable to roll back to an earlier app version.

**Changes:**
- In `backend/db.ts`, before running migrations when `from > 0 && from < migrations.length`, copy the file to `<file>.v<from>.bak` (or into a `migration-backups/` folder inside app data so synced user folders stay clean).
- Keep the last few migration backups per file so storage does not grow unbounded.
- Add a test in `tests/backups.test.ts` verifying an older-version `.tally` file creates a backup before migrating.

### 2.6 Add a "Generic / Other country" profile

**Goal:** Let anyone outside AU, NZ, US, IN, CA, and GB use Tiny Tally without waiting for bespoke tax-office support.

**Changes:**
- Add country code `'OTHER'` (or allow picking any ISO country from `WORLD_COUNTRIES` backed by a generic profile).
- During setup (`src/views/Welcome.vue`):
  - User picks currency (any ISO 4217 currency from a searchable list), financial year start, date format, paper size.
  - Optional simple tax toggle: user enters the tax name (for example `VAT`, `GST`, `Sales tax`), default rate, whether prices include tax, whether tax on purchases is claimable, and filing frequency.
- Provide a generic tax summary report (taxable sales, non-taxable sales, tax collected, claimable tax on purchases, net payable/refundable) with optional period lock.
- Keep `books.country` stored as the user's chosen code or `'OTHER'` with tax configuration stored in `meta`.

---

## 3. Core product upgrades (all countries)

Improvements that apply across every country and unblock real-world sole-trader workflows.

### 3.1 Foreign-currency bills and direct expenses

**Problem:**
- `backend/invoices.ts` (line 303) restricts foreign currency to `type !== 'bill'`, and `backend/entries.ts` has no foreign-currency metadata at all.
- Freelancers in every country pay overseas SaaS and contractor bills (USD/EUR) and need to match the exact home-currency amount that cleared their bank.

**Changes:**
- Extend `backend/invoices.ts` so bills (`doc_type = 'bill'`) also support `currency`, `fx_rate_micro`, `fc_net`, `fc_tax`, `fc_total`, and `recordPayment` with exchange gain/loss entries (`fx_of`) when the bank debit differs from the bill's carrying value.
- Update `src/views/InvoiceEditor.vue` and `src/views/InvoiceView.vue` to enable the currency picker and FX payment modal on bills.
- Optionally allow storing original foreign amount + currency note on direct `entries` (so an expense recorded straight from a bank statement can still note "USD 20.00" alongside the home-currency bank debit).

**Verification:**
- Add tests covering a foreign-currency bill, partial payment, full payment with FX gain/loss, and deletion of a payment with its paired `fx_of` row.

### 3.2 Contact tax IDs for B2B invoicing in all countries

**Problem:**
- `backend/entries.ts` (lines 505 to 508) only saves `contacts.tin` for AU/US vendors and Indian contacts. UK, Canadian, NZ, and future EU users cannot store a customer's or supplier's VAT/GST/Business Number.

**Changes:**
- Allow saving `contacts.tin` for both customers and vendors in any country whose profile defines a `contactTaxId` (UK VAT number, CA Business Number, NZ GST/IRD number, AU ABN on customers for tax invoices over $1,000, EU VAT ID).
- Validate using the country's checker (or allow foreign VAT IDs when `contact.country` is abroad).
- In `src/components/InvoiceDocument.vue`, print the customer's tax ID when present and required by the country (for example, AU tax invoices of $1,000+ require buyer identity or ABN; UK/EU B2B invoices require buyer VAT ID for reverse charge).

### 3.3 Claimable and deductible percentages on tax codes and categories

**Problem:**
- Canada requires 50% ITC on meals and entertainment (currently manual).
- New Zealand requires a 50% GST adjustment on entertainment (currently an annual manual IR372 adjustment).
- US Schedule C deducts 50% of meals (hardcoded in `scheduleC.ts`).
- Australia and UK disallow GST/VAT credits on entertainment.

**Changes:**
- Support an optional `itcPct` (0 to 100) on categories or tax codes so entering a $113 Canadian restaurant receipt automatically claims 50% of the HST as an ITC and puts the unclaimable half into the expense cost on the P&L and ledger.
- Show the split clearly in `src/components/EntryEditor.vue` and `src/views/InvoiceEditor.vue` so the user can override it when needed.

### 3.4 Financial-year tokens and annual sequence resets for invoice numbers

**Problem:**
- India (CGST Rule 46) requires invoice numbers to be unique per financial year and at most 16 characters. Many EU countries (Spain, Germany, France, Italy) also use year-prefixed annual sequences like `2026-0001` or `26-27/001`.
- Currently `invoice_prefix` is a static string with a monotonic `invoice_next` counter.

**Changes:**
- Support prefix tokens: `{YYYY}` (calendar year), `{YY}`, `{FY}` (e.g. `26-27` or `2027` based on `fiscalYearStart`).
- Add an optional `reset_numbering_yearly` setting (per books or per trading name). When enabled, `firstFree` in `backend/invoices.ts` finds the next sequence number within the resolved prefix for the document's `issueDate` instead of one global counter.
- Validate rendered numbers against country rules (such as India's 16-character limit in `gstNumberError`).

---

## 4. Bringing existing countries from Alpha to Beta

Each country below lists the concrete items needed before it can move from Alpha to Beta in `COUNTRY_STAGE`.

### 4.1 United Kingdom

#### 4.1.1 Tested MTD VAT bridging export
- Research and test exact spreadsheet/CSV layouts accepted by 2 to 3 popular HMRC-recognised bridging tools (for example, VitalTax, 123 Sheets, EasyMTD, Anna).
- Add a clean `.xlsx` export (or bridging-ready CSV with named cells/columns) from `src/views/TaxReturn.vue` alongside the raw detail CSV.
- Verify rounding rules for Boxes 6 to 9 against HMRC VAT Notice 700/12 and document the tested bridging workflow in `guide/tax.md`.

#### 4.1.2 B2B reverse charge on purchases and exports
- Add a reverse-charge purchase tax code (`RC` / `REV`) for UK books so overseas B2B services (foreign SaaS, contractors) add the VAT to both Box 1 (output VAT) and Box 4 (input VAT) while adding the net value to Box 6 and Box 7, per HMRC Notice 700/12.
- Support storing customer/supplier VAT numbers (`3.2`) and print reverse-charge notices on overseas B2B sales invoices when appropriate.
- Fix `byRate` in `backend/reports.ts` (line 693) so Cash Accounting Scheme VAT returns also show a rate breakdown.

#### 4.1.3 Self Assessment (SA103) and MTD for Income Tax readiness
- Add `src/shared/ukTaxYears.ts` (tax year 6 April to 5 April, HMRC mileage rates 45p first 10,000 miles / 25p after, simplified home-office flat rates by monthly hours, £90,000 VAT threshold, Personal Allowance and Income Tax / Class 4 NIC brackets for rough tax estimates).
- Update `src/shared/carRates.ts` (line 17) so `distanceUnit('GB')` returns `'mi'` and implements HMRC's 10,000-mile two-tier calculation.
- Add SA103F / SA103S category line mapping (Turnover, Cost of goods, Car/van/travel, Wages, Rent/rates/power, Repairs, Phone/fax/stationery, Advertising, Interest, Bank/card charges, Accountancy/legal, Depreciation/other) and an SA103 summary report.
- Add UK asset depreciation / Capital Allowances in `src/shared/depreciation.ts` (Annual Investment Allowance 100%, Main Pool 18% writing-down allowance, Special Rate Pool 6%, small pools write-off under £1,000).
- Enable `mileage` and `assets` for UK books (replacing `hasIncomeRules` via `2.1`).
- Add Self Assessment reminders: 31 January (balancing payment + first Payment on Account) and 31 July (second Payment on Account), plus quarterly MTD ITSA update windows (starting April 2026 for £50k+, April 2027 for £30k+).

#### 4.1.4 UK VAT due dates and threshold tracking
- Add UK VAT due date calculation (1 calendar month + 7 days after period end, adjusted for UK bank holidays) in `src/shared/dueDates.ts` / `holidays.ts`.
- Add the £90,000 rolling 12-month VAT registration threshold alert on the dashboard (`2.3`).

---

### 4.2 Canada

#### 4.2.1 Provincial taxes alongside federal GST (BC PST, SK PST, MB RST, QC QST)
- Depends on `5.1` (multi-component taxes per line).
- Support a second tax leg per line for non-harmonised provinces:
  - **Québec:** QST at 9.975% (claimable ITRs on purchases, separate Revenu Québec return).
  - **British Columbia (7% PST), Saskatchewan (6% PST), Manitoba (7% RST):** sales tax collected on taxable sales, not claimable on purchases (same purchase behavior as US sales tax), separate provincial liability account and return summary.
- Let Canadian books turn provincial tax registration on per province in Settings, while keeping single-tax HST (ON 13%, NS 14%, NB/NL/PE 15%) and federal-only GST (AB, YT, NT, NU) simple.

#### 4.2.2 T2125 income tax support
- Add `src/shared/caTaxYears.ts` (federal brackets, CPP/QPP self-employed contribution rates and YMPE/YAMPE ceilings, CRA per-km rates if used for sole proprietors, $30,000 small supplier threshold).
- Add Form T2125 (Statement of Business or Professional Activities) category mapping and summary report, including 50% meals and entertainment (`3.3`) and home-office business-use-of-home calculation.
- Add Capital Cost Allowance (CCA) in `src/shared/depreciation.ts` (common sole-trader classes: Class 8 20%, Class 10 30%, Class 10.1 passenger vehicles, Class 12 100%, Class 50 55% computers, with the half-year rule / Accelerated Investment Incentive).
- Add a T4A contractor payment summary report (due last day of February) using the existing contractor flag on vendors.

#### 4.2.3 Small supplier threshold, due dates, and Quick Method
- Track the $30,000 small supplier threshold over four consecutive calendar quarters (`2.3`).
- Add CRA GST/HST NETFILE due dates (monthly/quarterly: 1 month after period end; annual sole proprietors: payment due 30 April, return due 15 June) and Canadian statutory holidays.
- Optionally add the CRA Quick Method remittance calculation as a return mode for eligible small businesses.

---

### 4.3 India

#### 4.3.1 GSTR-1 structured summary and JSON export
- Extend `inGstReport` in `backend/reports.ts` to group sales into the tables GSTR-1 actually requires:
  - **4A (B2B):** invoice-level list where buyer has a GSTIN.
  - **5A (B2CL):** inter-state B2C invoices above ₹1,00,000.
  - **7 (B2CS):** state + rate summary for all other B2C sales.
  - **6A (EXP):** exports split by WPAY (with IGST) and WOPAY (under LUT).
  - **9B (CDNR / CDNUR):** credit notes referencing original invoice number and date.
  - **12 (HSN):** summary grouped by HSN/SAC code and rate (taxable value, IGST, CGST, SGST).
- Add a GSTR-1 CSV/JSON export matching the GST Offline Tool format so users do not re-type every invoice.

#### 4.3.2 ITC split by head (IGST, CGST, SGST) and purchase RCM
- Record place of supply / supplier state on bills and direct expenses in India so input tax credit splits accurately into IGST, CGST, and SGST.
- Show the GSTR-3B Table 4 summary by head (Eligible ITC, Blocked credit under Section 17(5), Net ITC) and display the mandatory IGST-first set-off calculation.
- Support Reverse Charge Mechanism (RCM) on purchases (foreign SaaS imports, legal services, GTA), where tax is payable in cash in Table 3.1(d) and claimable in Table 4(A)(3).

#### 4.3.3 Section 170 rounding, FY invoice numbering, and GST due dates
- Apply CGST Section 170 rounding (nearest whole rupee on tax) as an option or default on Indian invoices, matching `docs/TAX-SOURCES.md`.
- Wire annual financial-year invoice resets (`3.4`, April to March) for Rule 46 compliance.
- Add dashboard reminders for GSTR-1 (11th of next month, or 13th for QRMP), GSTR-3B (20th, or 22nd/24th for QRMP), and annual LUT renewal before 1 April.

#### 4.3.4 TDS receivable report and Section 44ADA income tax summary
- You already record client-deducted TDS into the `client-wht` holding account. Add a **TDS Receivable** report grouped by customer (with customer TAN/GSTIN, invoice total, and TDS deducted) to reconcile against Form 26AS and AIS.
- Add a lightweight **Section 44ADA** presumptive tax calculator for Indian professionals (50% deemed profit on gross receipts up to the statutory limit, plus advance tax due dates: 15 June, 15 September, 15 December, 15 March).

---

### 4.4 New Zealand

#### 4.4.1 Odd vs even two-monthly GST periods
- Add a `gstCycle: 'even' | 'odd'` (or reuse a `taxStagger` setting shared with UK's `vatQuarters`) so NZ two-monthly and six-monthly filers can choose odd-ending months (Jan, Mar, May, Jul, Sep, Nov) or even-ending months (Feb, Apr, Jun, Aug, Oct, Dec) without changing their financial year start.
- Update `booksTaxPeriods` in `src/lib/periods.ts` and `deadlines` in `backend/auNzTax.ts` to respect the chosen cycle.

#### 4.4.2 Investment Boost, ACC levies, and 6-monthly provisional tax
- Apply the 20% **Investment Boost** (for new business assets first used from 22 May 2025) in `src/shared/depreciation.ts`, adding an `isNewAsset` flag on `assets` so depreciation runs on the remaining 80% cost base automatically.
- Add an optional **ACC levy** estimate (Work + Earners' levy by BIC code or user-entered rate) on the NZ Income Tax page so sole traders see their real total cash obligation alongside provisional tax.
- Support the two-instalment provisional tax dates (28 October and 7 May for 31 March balance date) when `taxPeriod === 'six-monthly'`.

---

### 4.5 United States

#### 4.5.1 Lockable sales tax returns
- Bring `src/views/SalesTax.vue` onto the `tax_returns` table so US users can save drafts, mark periods filed, lock past periods, and record the state payment in one click just like AU, NZ, CA, and UK.
- Add optional per-state filing frequency and due-date reminders on the dashboard.

#### 4.5.2 IRS IRIS CSV export for 1099-NEC
- Keep Copy B printing for recipients, and add a "Export for IRS IRIS" CSV button on `src/views/Nec1099.vue` matching the IRS IRIS Taxpayer Portal CSV upload template.
- Add TIN format validation warnings (distinguishing EIN vs SSN formatting) and payer address fields needed on the upload.

#### 4.5.3 QBI deduction and state estimated tax in 1040-ES
- In `backend/usTax.ts` (`estimatedTax`), add an optional toggle for the 20% Qualified Business Income (Section 199A) deduction before applying `incomeTaxPct`, plus an optional state income tax percentage so the quarterly set-aside figure reflects both federal and state obligations.
- Verify 2026 Schedule C line 16b (vehicle loan interest) once final IRS instructions are published, as noted in `docs/TAX-SOURCES.md`.

---

### 4.6 Australia (Beta polish)

#### 4.6.1 ATO TPAR flat-file export
- Implement the ATO's published TPAR electronic lodgment file format (fixed-width `.txt` / `TPAR.C01`) on `src/views/Tpar.vue`. Users can upload this directly in ATO Online Services for Business without requiring SBR software certification.
- Add validation checks before export (payer ABN, branch number, phone, address; payee ABN, name, address, whole-dollar amounts).

#### 4.6.2 Accurate small business pool disposals
- Update `src/shared/depreciation.ts` (line 185) so selling an asset in the AU small business pool reduces the closing pool balance by the taxable-purpose proportion of termination value (rather than running a standalone balancing adjustment), and triggers assessable income only if the pool goes negative.

#### 4.6.3 Tax agent BAS lodgment dates and personal super note
- Replace the boolean `basOnline` toggle with a three-way choice: `standard` (paper), `online` (+2 weeks on Q1, Q3, Q4), or `agent` (tax/BAS agent lodgment program dates).
- Add a reminder/line on the AU Income Tax screen for tracking personal deductible superannuation contributions (informational, since they go on the personal return rather than P8).

---

## 5. Prerequisites for adding new countries

Complete these structural pieces before adding countries beyond the current six.

### 5.1 Multi-component tax model (`line_taxes`)

**Why:** Canada's non-HST provinces (GST + PST/QST), Indian compensation/health cess, and several US/international jurisdictions apply two independent taxes to one line item, sometimes compounded and sometimes reporting to separate tax agencies.

**Design:**
- Keep the single-tax fast path on `invoice_lines` and `entries` for single-tax countries, or add a child table `doc_line_taxes (line_id, agency, code, rate_ppm, tax_amount, claimable_amount)` and `entry_line_taxes`.
- Allow multiple tax liability accounts in `backend/ledger.ts` keyed by tax agency (`tax:federal`, `tax:provincial`), each with its own settlement category and return view.
- Render one total row per tax component on `InvoiceDocument.vue`.

### 5.2 Cross-border B2B and reverse-charge model

**Why:** Required for the entire EU, the UK, Switzerland, and Norway.

**Design:**
- Track customer/supplier VAT IDs (`3.2`) with format validation per country (EU country-prefixed VAT formats).
- Classify foreign contacts as `domestic`, `eu-b2b`, `eu-b2c`, or `non-eu` when the books' country is in the EU (or `domestic` / `export` elsewhere).
- Support reverse-charge sales (0% VAT, mandatory invoice legal text such as "Reverse charge: customer to account for VAT", reported separately for EC Sales Lists / Recapitulative Statements) and reverse-charge purchases (self-assessed output + input VAT).

### 5.3 Locale-aware dates, numbers, and invoice templates

**Why:** Today `src/lib/dates.ts` (line 17) hardcodes English month abbreviations (`['Jan', 'Feb', ...]`), `src/lib/money.ts` (line 24) falls back to the OS locale except for `INR`, and `src/components/InvoiceDocument.vue` hardcodes English legal strings.

**Design:**
- Store an optional `documentLocale` on books or trading names (defaulting to the country's locale) so printed invoices format dates, decimals, and thousand separators consistently regardless of the OS setting (for example, `1.234,56 €` for German invoices).
- Allow custom legal footnotes and payment blocks per template/trading name (IBAN, BIC, Germany *Steuernummer* vs *USt-IdNr.*, *Kleinunternehmerregelung* §19 UStG, France SIRET and *TVA non applicable, art. 293 B du CGI*).
- Keep app UI English-only at first unless full i18n is a goal, while making customer-facing documents fully localisable via template labels.

### 5.4 Standards-based file exports instead of live government APIs

**Why:** Live filing APIs (ATO SBR, IRD Gateway, HMRC MTD, EU Peppol access points) require vendor registration, OAuth servers, security audits, and ongoing certification that clash with a free, offline-first desktop app.

**Strategy:** Prioritise official offline file formats that users upload to government portals or bridging tools:
- Australia: ATO TPAR `.txt` file.
- United States: IRS IRIS 1099-NEC CSV.
- United Kingdom: tested MTD bridging `.xlsx` / CSV.
- India: GSTR-1 Offline Tool JSON.
- Europe (future): Peppol BIS Billing 3.0 UBL XML and ZUGFeRD / Factur-X PDF.

### 5.5 Recommended order for new countries

Once sections `2` and `5.1` to `5.3` are in place, add new countries in order of lowest friction to highest:

1. **Generic / Custom country (`2.6`):** unlocks every user worldwide immediately.
2. **Singapore (`SG`):** English, SGD, 9% GST, Form F5, quarterly filing, April/calendar FY options, very close to AU/NZ.
3. **Ireland (`IE`):** English, EUR, 23% / 13.5% / 9% / 0% VAT, bi-monthly VAT3, Form 11 income tax, close to UK and a clean first EU VAT testbed (introduces EU reverse charge and intra-community supplies without needing translated UI/docs yet).
4. **South Africa (`ZA`):** English, ZAR, 15% VAT, bi-monthly VAT201, March to February tax year, provisional tax (IRP6) very similar to NZ.
5. **Mainland Europe (`DE`, `NL`, `FR`, `ES`):** after `5.2` (EU reverse charge / OSS) and `5.3` (decimal commas, local invoice labels, IBAN, legal footers) are solid. Start with the Netherlands (`NL`, straightforward quarterly *BTW-aangifte*) or Germany (`DE`, huge sole-trader market, *UStVA* + *EÜR* + *Kleinunternehmer* mode).

---

## 6. Suggested execution order

To avoid doing work twice, tackle the plan in this sequence:

1. **Phase 1: Immediate fixes (`1.1` through `1.7`).** Ships clean bug fixes for UK VAT, holding accounts, asset change logs, defaults, copy leaks, and currency digits.
2. **Phase 2: Foundation refactor (`2.1` through `2.6`).** Extracts country modules, semantic tax roles, unified deadlines/thresholds, unified year-end pack, pre-migration backups, and the Generic country profile.
3. **Phase 3: Cross-cutting features (`3.1` through `3.4`).** Foreign-currency bills, B2B contact tax IDs, claimable/deductible percentages, and FY invoice numbering.
4. **Phase 4: Graduate existing countries to Beta (`4.1` through `4.6`).** Pick one country at a time based on where real users are (for example, finish AU polish `4.6` and NZ `4.4` quickly, then US `4.5`, then UK `4.1`, India `4.3`, and Canada `4.2` alongside `5.1`).
5. **Phase 5: Expand to new countries (`5.1` through `5.5`).** Multi-component taxes, EU reverse charge, locale document formatting, then Singapore, Ireland, South Africa, and mainland EU.
