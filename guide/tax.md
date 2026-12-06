# Tax returns

Tiny Tally works out your return from the tax codes on your transactions, invoices and bills. Check the figures, then copy them into your tax office's site or send them to your accountant. **Tiny Tally doesn't lodge anything for you.**

Find it in **Reports**. Only your own country's return is shown. Australia is in Beta and the other countries in Alpha: see [Countries](./countries).

::: tabs
== Australia
**BAS & GST** shows the BAS for a quarter, a month or a year, depending on how you report (set in Settings). It's Simpler BAS (G1, 1A and 1B), which the ATO uses for GST turnover under $10 million whether you report monthly or quarterly. The full labels (G2, G3, G4, G10 and G11) are shown greyed out at the end for reference. They're not on Simpler BAS, so you don't copy them across.

![A BAS worked out from the demo books](/shots/tax-return.webp)

Fill in wages (W1, W2) and any PAYG instalment (T7) if they apply. Switch between **Cash** and **Accrual** accounting. Add **GST adjustments** for anything that needs one.

**Show as Form** lays the BAS out like the ATO's quarterly statement: GST options, PAYG withheld, PAYG instalment, the summary (1A, 4, 5A, 8A, 1B, 8B) and the amount at 9, in whole-dollar boxes, with G2, G3, G10 and G11 filled in for reference. Boxes the books don't know, such as W3, 7 and 5B, are left blank to fill in by hand. **Print / Save PDF** prints whichever view is showing, so you can keep a copy of what you lodged or send it to your agent. It's a record of the figures, not a form the ATO accepts: lodge online, through your agent, or on the paper statement the ATO sends you. Tiny Tally remembers which view you last used.

**Business schedule** sets out your Profit & Loss by the labels on item P8 of your tax return (business and professional items). Each category maps to a label (new books start mapped; change it on the category). Type your stock on hand if you sell goods, and the hours you worked from home for the fixed rate method. Depreciation comes from the [asset register](./assets).

![The business schedule from the demo books](/shots/income-tax-return.webp)

- **Car trips**: log business trips in km. With **cents per km**, motor vehicle expenses are your km at the ATO rate (up to 5,000 km) and the car's running costs are left out. With a **logbook**, enter the year's total km and your business-use percentage, and it claims that share of the car's costs. Give each trip a vehicle name if you have more than one car: each gets its own 5,000 km, total km and logbook percentage.

![Car trips, each at the year's cents per km](/shots/car-trips.webp)

**PAYG instalments** works out each quarter's instalment, either the amount on the ATO's notice or your instalment rate times the quarter's income before GST, and checks it against the payments in your Income Tax Payment category. The dashboard reminds you as each BAS and instalment comes due.

**Taxable payments (TPAR)**: if you're in building and construction, cleaning, courier or road freight, IT, or security, turn on **On my TPAR** for each contractor (with their ABN). The report totals what you paid each one in the year, with GST, for 28 August, flags missing ABNs (which may need 47% withheld), and exports an ATO **TPAR.C01** flat file to upload directly in ATO Online Services for Business.

**No-ABN withholding**: when a contractor on your TPAR has no ABN, enter their invoice as a bill. Recording the payment fills in **No-ABN tax withheld** at 47%: the bill is paid in full, the whole cost counts, and the 47% goes to a **No-ABN tax withheld** account. It shows at W4 on your BAS (added to 8A) and in the TPAR's tax withheld column.

**PAYG on the BAS**: T7 is filled in from the PAYG instalments page for the quarter. Change it if your instalment notice says something different.

**Due dates** move past weekends and national public holidays (not state ones). In Settings, choose **How you lodge your BAS**: standard paper dates, **Online myself (+2 weeks)** (11 November, 12 May, 11 August), or **Registered tax or BAS agent (+4 weeks)** (25 November, 26 May, 25 August). PAYG instalments follow the same dates.

**Year-end pack** puts the year together for your tax agent: print it, or save the CSV files into one folder. Assets bought are marked for the instant asset write-off (under $20,000 each) or depreciation.

Not registered for GST? The dashboard warns you as your sales near $75,000 a year.
== New Zealand
**GST return** shows boxes 5 to 15 for your period: 2-monthly (odd or even ending months, set in Settings), monthly or 6-monthly, on a cash or accrual basis. Add **GST adjustments** for anything that needs one.

**IR10 summary** sets out your Profit & Loss by the IR10 boxes, to go with your IR3. Each category maps to a box (new books start mapped; change it on the category). Type your stock on hand if you sell goods, and your home office area for the square metre method.

- **Vehicle trips**: log business trips in km and pick the fuel. With **kilometre rates**, Tier 1 covers the business share of the first 14,000 km the vehicle travels in the year (enter the year's total km from the odometer) and Tier 2 the rest, and the running costs are left out. With a **logbook**, enter your business-use percentage and it claims that share of the costs. With more than one vehicle, name each on its trips: each has its own 14,000 km, total km, fuel and percentage.

**Tax withheld by clients**: if a client deducts withholding tax from what they pay you (schedular payments), put their rate on the contact. When you record their payment, the tax withheld is filled in: the invoice is paid in full, all of the income counts, and the tax goes to a **Tax withheld by clients** account as a credit for your IR3.

**Provisional tax** works out your instalments (three dates on standard GST: 28 August, 15 January, 7 May; or two dates for 6-monthly GST filers: 28 October, 7 May) with the standard method, last year's residual income tax plus 5%, or your own estimate, and checks them against payments in your Income Tax Payment category. It also shows a rough estimate of **ACC levies** (Earners', Working Safer, and an optional Work levy rate for your BIC code). The dashboard reminds you as each GST return and instalment comes due. Due dates move past weekends and national public holidays, Matariki and Labour Day included.

**Year-end pack** puts the year together for your accountant: print it, or save the CSV files into one folder. Assets bought are marked as low-value ($1,000 or less, expensed) or to depreciate, and new business assets first used from 22 May 2025 can apply the 20% **Investment Boost** in the asset register.

Not registered for GST? The dashboard warns you as your sales near $60,000 a year.
== United States
**Sales tax** totals your taxable and non-taxable sales and the sales tax you collected, grouped by tax rate. You can save drafts, mark periods filed (which locks transactions up to the period end), reopen to amend, and record the state payment in one click.

**Schedule C** fills in Parts I, II and V from your categories, for the last or current tax year. If a category isn't mapped to a line yet, a **Map categories** warning takes you there. When you pick a category's line, each line says what belongs on it. Lines are numbered as in the tax year: from 2026, interest on a business vehicle loan has its own line (16b) and other interest moves to 16c, so map a vehicle loan interest category to **Interest: vehicle loan**. Earlier years show it with other interest, as the form did then.

- **Returns and allowances** (line 2) are the credit notes on your sales.
- **Cost of goods sold** (Part III): map your stock purchases to lines 36 to 39 (new books start with a **Cost of Goods Sold** category), then type your inventory on hand at the start and end of the year. Each year's closing inventory becomes the next year's opening.
- **Other expenses** (line 27) are listed by category in Part V.
- **Car and truck expenses** (line 9): log business trips under **Mileage**. With the standard mileage rate, line 9 is your miles at the IRS rate for the day you drove (plus parking and tolls), and actual car costs are left out. Switch to actual costs on the Mileage page.
- **Business use of home** (line 30): type the square feet you use only for the business, for the simplified method ($5 a square foot, up to 300).

To see it laid out like the IRS form, set **Show as** to **Form**. It has every line of Parts I to V in the form's order, with your name, EIN, business address and accounting method filled in, and **Print / Save PDF** prints it on two pages. It's a record of the figures to copy onto Schedule C or give your tax preparer, not the form itself, so the questions and lines the books don't know (your SSN, business code, depletion) are left for you.

**Estimated tax** works out what to pay each quarter (Form 1040-ES): self-employment tax on your profit, optional 20% Section 199A QBI deduction, federal income tax at a rate you set, and an optional state income tax percentage. Add last year's tax for the safe harbor. Payments go to the category marked for estimated tax (Income Tax Payment, to start with), and the dashboard reminds you as each due date gets close.

**1099-NEC** lists the vendors you marked as getting a 1099 (on the contact, with their W-9 details) and what you paid them in the year. Payments by credit card are left out, since the card company reports them. It also suggests others you paid enough for services.

Each payee you paid enough has to get their copy of the 1099-NEC (Copy B) by the end of January. Set **Show** to **Recipient copies** for a page for each one, laid out like Copy B with the recipient instructions on the back of the form, then **Print / Save PDF** to print or email them. Use **Export for IRS IRIS** to generate a CSV formatted for the IRS IRIS Taxpayer Portal (with EIN/SSN format checks).

**Sales by state** totals your sales into each state against its economic nexus threshold, so you know when you have to register there. It uses the state on each customer. Set your own state in Settings. If you charge different rates, add them in Settings under **Other sales tax rates**: give a customer their usual rate, and the Sales tax report totals each rate separately. A customer with a resale or exemption certificate starts with no sales tax.

**Year-end tax pack** puts the year together for your tax preparer: print it, or save the CSV files into one folder.

The IRS figures these use (the 1099 threshold, mileage rates, the Social Security wage base, due dates) are kept for each tax year. For a year Tiny Tally doesn't have yet, it uses the latest figures and says so. The same goes for the ATO and IRD figures in Australia and New Zealand.

Your own health insurance and retirement plan contributions go on Schedule 1, not Schedule C, so record them in an owner's money category. Equipment is either **Small Equipment** (up to $2,500 an item, expensed as supplies) or **Equipment & Assets**, which stays off the Profit & Loss for your preparer to depreciate.
:::

## India: GST, GSTR-1, TDS and Section 44ADA

GST in India depends on what you sell, so each invoice line, bill line, product and transaction has its own **GST rate**, starting at 18%. Pick the rate for the item's HSN or SAC code. An invoice can mix rates, and its totals show CGST and SGST, or IGST, for each one. A credit note keeps the rates of the invoice it came from.

- **GSTR-1 JSON export**: on **GST summary**, choose **Export GSTR-1 JSON** to build a GST Offline Tool JSON file with Tables 4A (B2B), 5A (B2CL over ₹1,00,000), 6A (Exports WPAY/WOPAY), 7 (B2CS), 8 (Nil/Exempt), 9B (CDNR/CDNUR), and 12 (HSN/SAC).
- **ITC head split, RCM, and Rule 88A**: purchases split ITC into IGST, CGST, and SGST based on supplier state or GSTIN, and the summary shows the Rule 88A IGST-first set-off order and Section 170 whole-rupee payable rounding. Mark reverse-charge purchases with **Reverse charge (RCM)** (`RC`) to report them in Table 3.1(d) and Table 4(A)(3).
- **TDS & Section 44ADA**: in **Reports**, **TDS & Section 44ADA** lists TDS deducted by clients (for Form 26AS and AIS reconciliation) alongside 50% presumptive profit calculations and advance tax due dates.
- **Annual invoice numbering**: use `{FY}` in your invoice prefix with **Reset numbering each year** in Settings for CGST Rule 46 compliance.

## Canada: GST/HST, provincial taxes, T2125 and T4A

The **GST/HST return** shows lines 101 and 103 to 115 for a year, a quarter or a month. Line 103 counts every invoice in the period, paid or not, so there's no cash basis to choose. Line 101 includes zero-rated and exempt sales. Type any adjustments (lines 104 and 107), instalments (110) and rebates (111) that apply to you. Due dates move past weekends and federal statutory holidays.

The federal rate follows the customer's province:

| Where | Tax |
|---|---|
| Alberta, BC, Manitoba, Quebec, Saskatchewan, the territories | GST 5% |
| Ontario | HST 13% |
| New Brunswick, Newfoundland and Labrador, PEI | HST 15% |
| Nova Scotia | HST 14% (15% before 1 April 2025) |

Set the province on the contact, or on the invoice. An invoice can't be approved without one. Bills and transactions start at your own province's rate: change it on the line if the bill shows something else. A credit note keeps the rate of the invoice it came from.

- **Meals and entertainment**: seeded at 50% claimable ITC automatically; the unclaimable half stays in expense cost.
- **Provincial taxes (BC PST 7%, SK PST 6%, MB RST 7%, QC QST 9.975%)**: turn on provincial tax tracking in Settings to charge provincial tax alongside GST, track it in its own Balance Sheet liability account, and see it summarised separately from federal Lines 101 to 115. QST claims input tax refunds on purchases (50% on meals); PST and RST paid on purchases stay in expense cost.
- **CRA Quick Method**: turn on the Quick Method in Settings with your remittance rate to calculate Line 103 remittance and the 1% credit on the first $30,000.
- **Income tax, assets and contractors**: **Business statement (T2125)** maps categories to Form T2125 lines, **Assets** tracks CRA Capital Cost Allowance (Classes 8, 10, 12, and 50 with the half-year rule), **Vehicle trips** logs business driving against CRA per-km rates, and **T4A contractors (Box 048)** totals vendors paid $500 or more for the end-of-February deadline.

Tiny Tally doesn't file. Type the figures into GST/HST NETFILE or My Business Account, or send them to your accountant.

## United Kingdom: VAT, reverse charge and SA103

The **VAT return** shows the nine boxes for a quarter or a month. Tell Tiny Tally which months your quarters end in, under **Your VAT quarters end in** in Settings: they're on your registration certificate. Boxes 2, 8 and 9 only matter if you move goods between Northern Ireland and the EU. Boxes 6 to 9 are in whole pounds with the pence dropped; Box 5 keeps its pence.

Each invoice line, bill line, product and transaction has its own rate:

| Choose | For |
|---|---|
| VAT at 20% or 5% | Standard and reduced rate |
| Zero-rated | Zero-rated, for example printed books and brochures |
| Exempt or no VAT to reclaim | Exempt, for example most insurance |
| Outside the scope | Sales outside UK VAT, for example some services to customers abroad. Counted in Box 6 |
| Reverse charge (purchase) | Overseas B2B services: self-assesses 20% VAT into Boxes 1 and 4 and adds net to Boxes 6 and 7 |
| Reverse charge (sale) | Overseas B2B sales where the customer accounts for VAT (0% charged, reverse-charge notice printed) |
| Not reportable | Wages, drawings, VAT payments and anything else that stays off the return |

Business entertainment starts as *Exempt or no VAT to reclaim*, so it stays out of Box 4. **Check these defaults with your accountant**: what applies depends on what you sell and who to.

**Making Tax Digital.** VAT returns have to go to HMRC through compatible software unless you're exempt. Typing or copying the figures across doesn't count. Tiny Tally doesn't connect to HMRC. Instead, **Export VAT figures** saves an MTD-formatted CSV of the nine boxes (with Boxes 6 to 9 in whole pounds), which you import into bridging software to submit, or give to your accountant.

Accrual is the usual basis. Switch to Cash only if you're on HMRC's Cash Accounting Scheme. The Flat Rate Scheme and partial exemption aren't worked out.

**Self Assessment (SA103), mileage and Capital Allowances**: **Self-employment (SA103)** maps your categories to SA103 boxes with simplified working-from-home rates and a rough Income Tax + Class 4 NIC estimate. **Mileage** applies HMRC's 45p/25p AMAP rates, and **Assets** calculates AIA (100%), Main Pool (18%, 14% from 6 April 2026), Special Rate Pool (6%), and the £1,000 small-pool write-off. Selling an asset takes what you got off its pool rather than settling it on its own; only a pool that goes negative makes a balancing charge. Capital allowances show as SA103 box 57 and balancing charges as box 59. Turn on **Making Tax Digital for Income Tax** in Settings to add quarterly MTD ITSA reminders (7 Aug, 7 Nov, 7 Feb, 7 May) alongside 31 January and 31 July Self Assessment dates.

## Singapore, Ireland, South Africa and Other countries

- **Singapore (Alpha)**: 9% GST with **GST Form F5** (Boxes 1 to 8), S$1,000,000 registration threshold, UEN / GST Reg No checks, and IRAS due dates.
- **Ireland (Alpha)**: multi-rate VAT (23%, 13.5%, 9%, 4.8%), EU B2B reverse charge (`RC` / `RCS`), **VAT3 return** with VIES totals (ES1 / ES2), €42,500 services threshold, and ROS 23rd due dates.
- **South Africa (Alpha)**: 15% VAT with **VAT201 return**, March to February tax year, R1,000,000 threshold, SARS eFiling last-business-day due dates, and IRP6 provisional tax reminders.
- **Other / Custom**: choose any ISO 4217 currency, financial year, and optional custom tax name, rate, and claimable setting, with a lockable generic tax summary.

## Drafts, lodging and locking

For a BAS, GST, GST/HST or VAT return:

1. **Save draft** keeps the figures you've entered while you check.
2. After the period has ended, **Mark as lodged…** once you've lodged, filed or submitted it. This locks every transaction and invoice up to the end of the period, so the figures you reported can't change.
3. **Record payment** (or **Record the refund**) when the money moves.

Found a mistake? **Reopen to amend** unlocks it.

**Transactions in this period** lists everything behind the figures, and **History** shows past returns.

::: tip The rules change
Tiny Tally's tax figures are checked against the tax office's published guidance, and each return says when it was last checked. If you're unsure about anything, ask your accountant.
:::
