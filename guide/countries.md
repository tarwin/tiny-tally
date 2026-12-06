# Countries

The country you choose for your books sets the currency, the tax rules and the reports you get. Each country is at a stage, shown as a tag when you create books or try the demo:

- **Beta**: used with real books, and still being polished.
- **Alpha**: built from the tax office's published guidance, but not yet used to keep real books. Check the figures with your accountant before relying on them.

Tiny Tally never lodges anything for you, at any stage: it works out the figures for you or your accountant to check and file. See [Tax returns](./tax) for how each country's return works.

| Country | Stage | What's included |
|---|---|---|
| Australia | **Beta** | GST and BAS (standard, online, and agent dates), PAYG instalments, TPAR (with ATO `.C01` export), no-ABN withholding, car trips, asset register and business schedule (P8) |
| Canada | Alpha | GST/HST by province, optional BC/SK PST, MB RST and QC QST, Quick Method, Form T2125, CCA asset register, vehicle trips and T4A contractors |
| Ireland | Alpha | Multi-rate VAT (23% / 13.5% / 9% / 4.8%), EU B2B reverse charge, Revenue VAT3 + VIES totals, ROS due dates and Form 11 reminder |
| India | Alpha | Per-line GST split into CGST/SGST/IGST, GSTR-1 Offline Tool JSON export, ITC head split and RCM, TDS receivable and Section 44ADA summary |
| New Zealand | Alpha | GST returns (odd/even cycles), IR10 summary, provisional tax (3 or 2 instalments) with ACC levy estimate, vehicle trips and asset register (with 20% Investment Boost) |
| Singapore | Alpha | 9% GST, IRAS GST Form F5 summary, S$1M threshold, UEN validation and IRAS Form B reminder |
| South Africa | Alpha | 15% VAT, SARS VAT201 summary, March to February tax year, R1M threshold and IRP6 provisional tax reminders |
| United Kingdom | Alpha | Multi-rate VAT with reverse charge and MTD bridging CSV, SA103 summary, HMRC 45p/25p mileage, Capital Allowances (AIA/pools), Self Assessment and optional MTD ITSA reminders |
| United States | Alpha | Lockable sales tax returns, Schedule C, Form 1040-ES (with QBI and state tax), 1099-NEC (Copy B + IRS IRIS CSV), mileage and MACRS asset register |
| Other / Custom | Custom | Any ISO 4217 currency, custom financial year, optional custom tax name/rate/claimable setting, and generic lockable tax summary |

## Australia: Beta

Australia has been used to keep real books, including books brought across from QuickBooks and Reckon with a [portable company file](./importing#quickbooks-desktop-and-reckon-accounts). The BAS has been checked against the same quarter in Reckon: where the two differed, the difference came down to tax codes in the original file, which the import now points out as **Tax codes to check**.

What's covered:

- **BAS**: Simpler BAS (G1, 1A and 1B), with the full labels (G2, G3, G4, G10, G11) for reference, PAYG withholding (W1, W2, W4) and the PAYG instalment (T7). Cash or accrual, quarterly, monthly or annual, with standard, self-lodged online (+2 weeks), or registered agent (+4 weeks) due dates.
- **Income tax**: the business schedule (item P8), PAYG instalments, car trips (cents per km or logbook), working from home, and an asset register with the instant asset write-off and small business pool.
- **Contractors**: TPAR (including ATO `TPAR.C01` upload file) and no-ABN withholding at 47%.

Not covered: payroll (Single Touch Payroll), fuel tax credits, wine equalisation tax and luxury car tax, and the full BAS for GST turnover of $10 million or more.

## Alpha countries

Canada, Ireland, India, New Zealand, Singapore, South Africa, the United Kingdom and the United States follow each tax office's published guidance, named on the return page with the date it was checked against. They haven't been used to keep real books yet, so check the figures with your accountant before lodging or filing.

If you keep real books in one of these countries, any figure that looks wrong is worth reporting: that's how a country moves to Beta.
