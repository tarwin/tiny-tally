<script setup lang="ts">
// Unified year-end pack: everything an accountant or tax preparer asks for
// over one financial/tax year, on one printable page and exportable as a
// folder of CSV files.
// - US: Schedule C, mileage log, estimated tax, 1099-NEC, assets, sales tax, transactions.
// - AU & NZ: Business schedule (P8) / IR10, car & trip log, PAYG / provisional tax,
//   client WHT (NZ), TPAR (AU), assets bought, transactions.
// - UK: SA103 summary, mileage log, assets bought, financial statements, transactions.
// - Canada: T2125 summary, vehicle trips, T4A contractors, assets bought, financial statements, transactions.
// - India: Section 44ADA summary, TDS receivable, financial statements, transactions.
// - Other countries (SG, IE, ZA, OTHER): Profit & Loss, Balance Sheet, Trial Balance, transactions.
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Banner, Card, CardSection, Page, Select, toast } from '@octans/ui';
import {
  api,
  errorMessage,
  type AssetBought,
  type BalanceSheet,
  type CarYear,
  type EstimatedTaxReport,
  type In44adaReport,
  type InTdsReport,
  type IncomeReturnReport,
  type Nec1099Report,
  type OtherMovement,
  type PaygReport,
  type ProfitAndLoss,
  type ProvisionalReport,
  type SalesTaxReport,
  type ScheduleCReport,
  type T4aReport,
  type TparReport,
  type TrialBalance,
  type TripList,
} from '../lib/api';
import { allEntries, csvMoney, entryCsvRows, toCsv } from '../lib/csv';
import { formatDay, today } from '../lib/dates';
import { onBooksChanged } from '../lib/live';
import { formatMoney, ratePercent } from '../lib/money';
import { printElement } from '../lib/print';
import { booksProfile, session } from '../lib/session';
import type { Cell } from '../shared/csv';
import { incomeYearLabel, incomeYearOf, incomeYearRange } from '../shared/incomeYear';
import { ukIncomeTaxEstimate } from '../shared/ukTaxYears';

const router = useRouter();
const books = computed(() => session.books!);
const profile = computed(() => booksProfile());
const country = computed(() => books.value.country);
const us = computed(() => country.value === 'US');
const au = computed(() => country.value === 'AU');
const gb = computed(() => country.value === 'GB');
const ca = computed(() => country.value === 'CA');
const ind = computed(() => country.value === 'IN');
const auNz = computed(() => country.value === 'AU' || country.value === 'NZ');
const hasIncomeSchedule = computed(() => auNz.value || gb.value || ca.value);
const money = (v: number) => formatMoney(v, books.value.currency);
const dist = (tenths: number) => (tenths / 10).toLocaleString(undefined, { maximumFractionDigits: 1 });
const ys = computed(() => books.value.fiscalYearStart);

const thisYear = computed(() => incomeYearOf(today(), ys.value));
const defaultYear = () => {
  if (us.value) {
    const now = new Date();
    return now.getMonth() < 10 ? now.getFullYear() - 1 : now.getFullYear();
  }
  return thisYear.value - 1;
};
const year = ref(defaultYear());
const yearOptions = computed(() =>
  [0, 1, 2, 3].map((i) => ({ label: incomeYearLabel(thisYear.value - i, ys.value), value: thisYear.value - i })),
);
const range = computed(() => incomeYearRange(year.value, ys.value));
const label = computed(() => incomeYearLabel(year.value, ys.value));

// US data
const sc = ref<ScheduleCReport | null>(null);
const est = ref<EstimatedTaxReport | null>(null);
const nec = ref<Nec1099Report | null>(null);
const sales = ref<SalesTaxReport | null>(null);
const trips = ref<TripList | null>(null);
const usAssets = ref<OtherMovement[]>([]);

// AU / NZ / GB / CA shared income-schedule data
const ret = ref<IncomeReturnReport | null>(null);
const car = ref<CarYear | null>(null);
const instalments = ref<PaygReport | ProvisionalReport | null>(null);
const tpar = ref<TparReport | null>(null);
const t4a = ref<T4aReport | null>(null);
const auNzAssets = ref<{ limit: number; assets: AssetBought[]; writeOff: number; depreciate: number } | null>(null);

// India data
const inTds = ref<InTdsReport | null>(null);
const in44 = ref<In44adaReport | null>(null);

// General financial statements (GB, CA, IN, SG, IE, ZA, OTHER)
const pnl = ref<ProfitAndLoss | null>(null);
const bs = ref<BalanceSheet | null>(null);
const tb = ref<TrialBalance | null>(null);

const loading = ref(false);
const sheet = ref<HTMLElement | null>(null);

async function load() {
  loading.value = true;
  try {
    const t = today();
    const basis = books.value.taxBasis;
    if (us.value) {
      const [a, b, c, d, e, pl] = await Promise.all([
        api.scheduleCReport({ ...range.value, basis }),
        api.estimatedTaxReport({ year: year.value, today: t, project: false }),
        api.nec1099Report(year.value),
        books.value.taxEnabled ? api.salesTaxReport({ ...range.value, basis }) : Promise.resolve(null),
        api.listTrips(range.value),
        api.profitAndLoss({ ...range.value, basis }),
      ]);
      sc.value = a;
      est.value = b;
      nec.value = c;
      sales.value = d;
      trips.value = e;
      usAssets.value = pl.other.filter((o) => o.class === 'asset');
    } else if (auNz.value) {
      const [a, b, c, d, e] = await Promise.all([
        api.incomeReturnReport(range.value),
        api.carYear(year.value),
        au.value ? api.paygReport({ year: year.value, today: t }) : api.provisionalReport({ year: year.value, today: t }),
        au.value ? api.tparReport(year.value) : Promise.resolve(null),
        api.assetsBought(range.value),
      ]);
      ret.value = a;
      car.value = b;
      instalments.value = c;
      tpar.value = d;
      auNzAssets.value = e;
    } else {
      const [pl, b, trial, incRet, carYr, assetsB, t4aRep, tdsRep, p44Rep] = await Promise.all([
        api.profitAndLoss({ ...range.value, basis }),
        api.balanceSheet(range.value.to, range.value.from),
        api.trialBalance(range.value.to),
        gb.value || ca.value ? api.incomeReturnReport({ ...range.value, basis }) : Promise.resolve(null),
        gb.value || ca.value ? api.carYear(year.value) : Promise.resolve(null),
        gb.value || ca.value ? api.assetsBought(range.value) : Promise.resolve(null),
        ca.value ? api.t4aReport({ year: year.value }) : Promise.resolve(null),
        ind.value ? api.inTdsReport(range.value) : Promise.resolve(null),
        ind.value ? api.in44adaReport({ year: year.value }) : Promise.resolve(null),
      ]);
      pnl.value = pl;
      bs.value = b;
      tb.value = trial;
      ret.value = incRet;
      car.value = carYr;
      auNzAssets.value = assetsB;
      t4a.value = t4aRep;
      inTds.value = tdsRep;
      in44.value = p44Rep;
    }
  } finally {
    loading.value = false;
  }
}
watch(year, load, { immediate: true });
onBooksChanged(load);

const yearOver = computed(() => today() > range.value.to);
const necNeeded = computed(() => nec.value?.payees.filter((p) => p.needsForm) ?? []);
const withheld = computed(() => (!au.value && instalments.value ? (instalments.value as ProvisionalReport).withheld : null));
const tparPaid = computed(() => tpar.value?.payees.filter((p) => p.gross) ?? []);
const t4aOver = computed(() => t4a.value?.payees.filter((p) => p.overThreshold) ?? []);
const ukEst = computed(() => (gb.value && ret.value ? ukIncomeTaxEstimate(ret.value.totals.net, year.value) : null));
const carTotal = computed(() =>
  car.value && car.value.vehicles.every((v) => v.inputs.totalTenths)
    ? car.value.vehicles.reduce((t, v) => t + v.inputs.totalTenths!, 0)
    : 0,
);
const unmapped = computed(() => (us.value ? sc.value?.unmapped ?? [] : hasIncomeSchedule.value ? ret.value?.unmapped ?? [] : []));
const unmappedTarget = computed(() => (au.value ? 'a P8 label' : gb.value ? 'an SA103 box' : ca.value ? 'a T2125 line' : 'an IR10 box'));

// ---- CSV builders ----------------------------------------------------------------

function scheduleCRows(r: ScheduleCReport): Cell[][] {
  return [
    ['Line', 'Description', 'Category', 'Amount'],
    ['1', 'Gross receipts or sales', '', csvMoney(r.partI.grossReceipts)],
    ['2', 'Returns and allowances', '', csvMoney(r.partI.returns)],
    ['4', 'Cost of goods sold', '', csvMoney(r.partI.costOfGoodsSold)],
    ['5', 'Gross profit', '', csvMoney(r.partI.grossProfit)],
    ...r.lines.flatMap((l) => [
      ...l.categories.map((c) => [l.line, l.label, c.name, csvMoney(c.total)]),
      [l.line, l.label, 'Total' + (l.deductible !== l.total ? ' (deductible)' : ''), csvMoney(l.deductible)],
    ]),
    ['7', 'Gross income', '', csvMoney(r.totals.grossIncome)],
    ['28', 'Total expenses', '', csvMoney(r.totals.totalExpenses)],
    ['30', `Business use of home (simplified, ${r.homeOffice.sqFt} sq ft)`, '', csvMoney(r.totals.homeOffice)],
    ['31', 'Net profit or loss', '', csvMoney(r.totals.netProfit)],
    ...(r.partIII.used
      ? [['35', 'Inventory at beginning of year', '', csvMoney(r.partIII.openingInventory)], ['41', 'Inventory at end of year', '', csvMoney(r.partIII.closingInventory)]]
      : []),
    ...(r.vehicle.milesTenths ? [['44a', 'Business miles', '', (r.vehicle.milesTenths / 10).toFixed(1)]] : []),
    ...r.unmapped.map((u) => ['', 'Not on a line', u.name, csvMoney(u.total)]),
  ];
}

function pnlRows(pl: ProfitAndLoss): Cell[][] {
  return [
    ['Side', 'Category', 'Amount'],
    ...pl.income.map((r) => ['Income', r.name, csvMoney(r.total)]),
    ['Income', 'Total income', csvMoney(pl.totals.income)],
    ...pl.expense.map((r) => ['Expense', r.name, csvMoney(r.total)]),
    ['Expense', 'Total expenses', csvMoney(pl.totals.expense)],
    ['Net', 'Net profit or loss', csvMoney(pl.totals.net)],
  ];
}

function balanceSheetRows(s: BalanceSheet): Cell[][] {
  const sec = (title: string, groups: BalanceSheet['assets'], total: number): Cell[][] => [
    ...groups.flatMap((g) => g.items.map((i): Cell[] => [title, g.group, i.name, csvMoney(i.amount)])),
    [title, '', `Total ${title.toLowerCase()}`, csvMoney(total)],
  ];
  return [
    ['Section', 'Group', 'Account', 'Amount'],
    ...sec('Assets', s.assets, s.totals.assets),
    ...sec('Liabilities', s.liabilities, s.totals.liabilities),
    ...sec('Equity', s.equity, s.totals.equity),
  ];
}

async function saveFiles() {
  const folder = await tiny.dialog.pickFolder();
  if (!folder) return;
  const sep = folder.includes('\\') && !folder.includes('/') ? '\\' : '/';
  const safe = (s: string) => s.replace(/[\\/:*?"<>|]/g, '-');
  const folderLabel = us.value ? `${books.value.name} tax pack ${label.value}` : `${books.value.name} year end ${label.value}`;
  const dir = `${folder}${sep}${safe(folderLabel)}`;
  try {
    await api.makeDir(dir);
    const files: [string, Cell[][]][] = [];
    if (us.value && sc.value) {
      files.push(
        ['Schedule C', scheduleCRows(sc.value)],
        ['Mileage log', [
          ['Date', 'Purpose', 'From', 'To', 'Vehicle', 'Miles', 'Rate (cents a mile)', 'Deduction'],
          ...[...(trips.value?.trips ?? [])].reverse().map((t) => [t.date, t.purpose, t.fromPlace ?? '', t.toPlace ?? '', t.vehicle ?? '', (t.distanceTenths / 10).toFixed(1), (t.rate / 10).toFixed(1), csvMoney(t.value)]),
        ]],
        ['1099-NEC payees', [
          ['Recipient TIN', 'Recipient name', 'Address', 'State', 'Box 1 nonemployee compensation', 'Needs a 1099'],
          ...(nec.value?.payees ?? []).map((p) => [p.tin ?? '', p.legalName ?? p.name, p.address ?? '', p.state ?? '', csvMoney(p.paid), p.needsForm ? 'Yes' : 'No']),
        ]],
        ['Estimated tax payments', [
          ['Date', 'Memo', 'Amount'],
          ...(est.value?.payments ?? []).map((p) => [p.date, p.memo ?? '', csvMoney(p.amount)]),
        ]],
        ['Assets bought or sold', [
          ['Category', 'Money out or in', 'Total', 'Transactions'],
          ...usAssets.value.map((a) => [a.name, a.kind === 'expense' ? 'Bought' : 'Sold', csvMoney(a.total), a.count]),
        ]],
      );
      if (sales.value) {
        files.push(['Sales tax', [
          ['Rate', 'State', 'Taxable sales', 'Sales tax'],
          ...sales.value.byRate.map((r) => [`${r.name} (${ratePercent(r.ratePpm)}%)`, r.state ?? '', csvMoney(r.taxableSales), csvMoney(r.taxCollected)]),
          ['Non-taxable sales', '', csvMoney(sales.value.totals.nonTaxableSales), ''],
        ]]);
      }
    } else if (auNz.value && ret.value) {
      const r = ret.value;
      files.push(
        [au.value ? 'Business schedule' : 'IR10 summary', [
          [au.value ? 'Label' : 'Box', 'Description', 'Category', 'Amount'],
          ...r.lines.flatMap((l) => [
            ...l.categories.map((c) => [l.code, l.label, c.name, csvMoney(c.total)]),
            ...l.notes.map((n) => [l.code, l.label, n, '']),
            [l.code, l.label, 'Total', csvMoney(l.total)],
          ]),
          ['', 'Opening stock', '', csvMoney(r.stock.opening)],
          ['', 'Closing stock', '', csvMoney(r.stock.closing)],
          ['', 'Total income', '', csvMoney(r.totals.income)],
          ['', 'Cost of sales', '', csvMoney(r.totals.costOfSales)],
          ['', 'Total expenses', '', csvMoney(r.totals.expenses)],
          ['', 'Net profit', '', csvMoney(r.totals.net)],
        ]],
        ['Trip log', [
          ['Date', 'Purpose', 'From', 'To', 'Vehicle', 'Km'],
          ...[...(car.value?.trips ?? [])].reverse().map((t) => [t.date, t.purpose, t.fromPlace ?? '', t.toPlace ?? '', t.vehicle ?? '', (t.distanceTenths / 10).toFixed(1)]),
          ['', 'Business km', '', '', '', ((car.value?.distanceTenths ?? 0) / 10).toFixed(1)],
          ...(car.value?.inputs.vehicleTotalTenths ? [['', 'Total km for the year', '', '', '', (car.value.inputs.vehicleTotalTenths / 10).toFixed(1)]] : []),
          ...(car.value?.businessPct != null ? [['', 'Business use', '', '', '', `${car.value.businessPct}%`]] : []),
        ]],
        [au.value ? 'PAYG instalments paid' : 'Provisional tax paid', [
          ['Date', 'Memo', 'Amount'],
          ...(instalments.value?.payments ?? []).map((p) => [p.date, p.memo ?? '', csvMoney(p.amount)]),
        ]],
      );
      if (withheld.value) {
        files.push(['Tax withheld by clients', [['Client', 'Tax withheld'], ...withheld.value.byClient.map((c) => [c.name ?? '', csvMoney(c.amount)])]]);
      }
      if (tpar.value) {
        files.push(['TPAR contractors', [
          ['ABN', 'Name', 'Address', 'Gross paid (incl. GST)', 'GST'],
          ...tparPaid.value.map((p) => [p.abn ?? '', p.legalName ?? p.name, p.address ?? '', csvMoney(p.gross), csvMoney(p.gst)]),
        ]]);
      }
      files.push(['Assets bought', [
        ['Date', 'Category', 'From', 'Memo', 'Cost', au.value ? 'Instant asset write-off' : 'Low-value asset'],
        ...(auNzAssets.value?.assets ?? []).map((a) => [a.date, a.category, a.contact ?? '', a.memo ?? '', csvMoney(a.cost), a.writeOff ? 'Yes' : 'No']),
      ]]);
    } else if (pnl.value && bs.value && tb.value) {
      if ((gb.value || ca.value) && ret.value) {
        const r = ret.value;
        files.push([gb.value ? 'SA103 summary' : 'T2125 summary', [
          [gb.value ? 'Box' : 'Line', 'Description', 'Category', 'Amount'],
          ...r.lines.flatMap((l) => [
            ...l.categories.map((c) => [l.code, l.label, c.name, csvMoney(c.total)]),
            ...l.notes.map((n) => [l.code, l.label, n, '']),
            [l.code, l.label, 'Total', csvMoney(l.total)],
          ]),
          ['', 'Total income', '', csvMoney(r.totals.income)],
          ['', 'Cost of sales', '', csvMoney(r.totals.costOfSales)],
          ['', 'Total expenses', '', csvMoney(r.totals.expenses)],
          ['', 'Net profit', '', csvMoney(r.totals.net)],
        ]]);
      }
      if ((gb.value || ca.value) && car.value) {
        const u = gb.value ? 'Miles' : 'Km';
        files.push([gb.value ? 'Mileage log' : 'Trip log', [
          ['Date', 'Purpose', 'From', 'To', 'Vehicle', u],
          ...[...car.value.trips].reverse().map((t) => [t.date, t.purpose, t.fromPlace ?? '', t.toPlace ?? '', t.vehicle ?? '', (t.distanceTenths / 10).toFixed(1)]),
          ['', `Business ${u.toLowerCase()}`, '', '', '', (car.value.distanceTenths / 10).toFixed(1)],
        ]]);
      }
      if ((gb.value || ca.value) && auNzAssets.value?.assets.length) {
        files.push(['Assets bought', [
          ['Date', 'Category', 'From', 'Memo', 'Cost'],
          ...auNzAssets.value.assets.map((a) => [a.date, a.category, a.contact ?? '', a.memo ?? '', csvMoney(a.cost)]),
        ]]);
      }
      if (ca.value && t4a.value?.payees.length) {
        files.push(['T4A contractors', [
          ['Contractor', 'Legal name', 'SIN / BN', 'Address', 'Fees before tax (Box 048)', 'GST/HST', 'Total paid', 'Over $500'],
          ...t4a.value.payees.map((p) => [p.name, p.legalName ?? '', p.tin ?? '', p.address ?? '', csvMoney(p.net), csvMoney(p.tax), csvMoney(p.gross), p.overThreshold ? 'Yes' : 'No']),
        ]]);
      }
      if (ind.value && in44.value) {
        files.push(['Section 44ADA summary', [
          ['Metric', 'Amount'],
          ['Gross receipts (accrual)', csvMoney(in44.value.grossReceipts)],
          ['Cash receipts', csvMoney(in44.value.cashReceipts)],
          ['Presumptive taxable profit (50%)', csvMoney(in44.value.presumptiveProfit)],
          ['Actual P&L net profit', csvMoney(in44.value.actualProfit)],
        ]]);
      }
      if (ind.value && inTds.value?.entries.length) {
        files.push(['TDS receivable', [
          ['Date', 'Client', 'GSTIN', 'Invoice', 'Details', 'TDS deducted'],
          ...inTds.value.entries.map((e) => [e.date, e.contactName, e.gstin ?? '', e.invoiceNumber ?? '', e.memo ?? '', csvMoney(e.amount)]),
          ['', 'Total', '', '', '', csvMoney(inTds.value.total)],
        ]]);
      }
      files.push(
        ['Profit and loss', pnlRows(pnl.value)],
        ['Balance sheet', balanceSheetRows(bs.value)],
        ['Trial balance', [
          ['Account', 'Type', 'Group', 'Debit', 'Credit'],
          ...tb.value.rows.map((r) => [r.name, r.type, r.group, r.debit ? csvMoney(r.debit) : '', r.credit ? csvMoney(r.credit) : '']),
        ]],
      );
    }
    files.push(['Transactions', entryCsvRows(await allEntries({ from: range.value.from, to: range.value.to }))]);
    for (const [name, rows] of files) await api.writeText(`${dir}${sep}${safe(`${name} ${label.value}`)}.csv`, toCsv(rows));
    toast({
      title: us.value ? 'Tax pack saved' : 'Year-end pack saved',
      content: `${files.length} files in ${dir.slice(dir.lastIndexOf(sep) + 1)}`,
      tone: 'success',
      actions: [{ label: 'Show', onAction: () => void tiny.app.shell.reveal(dir) }],
    });
  } catch (e) {
    toast({ title: "Couldn't save the pack", content: errorMessage(e), tone: 'error' });
  }
}
</script>

<template>
  <Page
    :title="us ? 'Year-end tax pack' : 'Year-end pack'"
    :breadcrumbs="[{ label: 'Reports', onAction: () => router.push('/reports') }]"
    size="fullWidth"
    :primary-action="{ label: 'Save files…', icon: 'mdi:folder-download-outline', onAction: saveFiles }"
    :secondary-actions="[{ label: 'Print / Save PDF', icon: 'mdi:printer-outline', onAction: () => printElement(sheet) }]"
  >
    <div class="Controls">
      <Select v-model="year" :label="us ? 'Tax year' : 'Financial year'" :options="yearOptions" />
    </div>

    <Banner v-if="!yearOver" status="info" title="This year isn't over yet" class="Gap">
      <p>The figures are up to today. Make the pack again after {{ formatDay(range.to) }}.</p>
    </Banner>
    <Banner
      v-if="unmapped.length"
      status="warning"
      :title="us ? 'Some categories aren\'t on a Schedule C line' : `Some categories aren't on ${unmappedTarget}`"
      class="Gap"
    >
      <p>{{ unmapped.map((u) => u.name).join(', ') }}. Map them in Categories so they're counted in the right place.</p>
    </Banner>

    <Card>
      <CardSection>
        <div ref="sheet" :class="{ Loading: loading }">
          <div class="ReportHead">
            <h2>{{ books.name }}: {{ us ? 'Tax pack' : 'Year-end pack' }}, {{ label }}</h2>
            <p>
              {{ formatDay(range.from) }} – {{ formatDay(range.to) }} · {{ books.taxBasis === 'cash' ? 'Cash' : 'Accrual' }} basis{{ books.taxId ? ` · ${profile.taxId.label} ${books.taxId}` : '' }} · Made {{ formatDay(today()) }}
            </p>
          </div>

          <!-- US sections -->
          <template v-if="us">
            <template v-if="sc">
              <h3>Schedule C</h3>
              <table class="Report">
                <tbody>
                  <tr><td class="Line">1</td><td>Gross receipts or sales</td><td class="num">{{ money(sc.partI.grossReceipts) }}</td></tr>
                  <tr v-if="sc.partI.returns"><td class="Line">2</td><td>Returns and allowances</td><td class="num">{{ money(sc.partI.returns) }}</td></tr>
                  <tr v-if="sc.partI.costOfGoodsSold"><td class="Line">4</td><td>Cost of goods sold</td><td class="num">{{ money(sc.partI.costOfGoodsSold) }}</td></tr>
                  <tr v-for="l in sc.lines.filter((x) => x.part === 'I' && x.key !== 'gross-receipts')" :key="l.key"><td class="Line">{{ l.line }}</td><td>{{ l.label }}</td><td class="num">{{ money(l.total) }}</td></tr>
                  <tr class="Report__total"><td class="Line">7</td><td>Gross income</td><td class="num">{{ money(sc.totals.grossIncome) }}</td></tr>
                  <tr v-for="l in sc.lines.filter((x) => x.part === 'II')" :key="l.key">
                    <td class="Line">{{ l.line }}</td>
                    <td>{{ l.label }}<span class="subdued Small"> · {{ l.categories.map((c) => c.name).join(', ') }}</span></td>
                    <td class="num">{{ money(l.deductible) }}</td>
                  </tr>
                  <tr class="Report__total"><td class="Line">28</td><td>Total expenses</td><td class="num">{{ money(sc.totals.totalExpenses) }}</td></tr>
                  <tr v-if="sc.totals.homeOffice"><td class="Line">30</td><td>Business use of home ({{ sc.homeOffice.sqFt }} sq ft, simplified)</td><td class="num">{{ money(sc.totals.homeOffice) }}</td></tr>
                  <tr class="Report__grand"><td class="Line">31</td><td>Net profit or loss</td><td class="num">{{ money(sc.totals.netProfit) }}</td></tr>
                </tbody>
              </table>
            </template>

            <h3>Vehicle</h3>
            <p v-if="!trips?.distanceTenths" class="subdued">No trips in the mileage log.</p>
            <p v-else>
              {{ dist(trips.distanceTenths) }} business miles in {{ trips.trips.length }} trips, {{ money(trips.value) }} at the standard
              mileage rate. Line 9 uses {{ sc?.vehicle.method === 'mileage' ? 'the standard mileage rate' : 'actual car costs' }}.
            </p>

            <h3>Estimated tax paid</h3>
            <p v-if="!est?.payments.length" class="subdued">No estimated tax payments recorded.</p>
            <table v-else class="Report">
              <tbody>
                <tr v-for="p in est.payments" :key="p.id"><td>{{ formatDay(p.date) }}</td><td class="subdued">{{ p.memo }}</td><td class="num">{{ money(p.amount) }}</td></tr>
                <tr class="Report__total"><td colspan="2">Total</td><td class="num">{{ money(est.totalPaid) }}</td></tr>
              </tbody>
            </table>
            <p class="subdued Small no-print">
              Depreciation for Form 4562 is worked out in the <a href="#" @click.prevent="router.push('/assets')">asset register</a>.
            </p>

            <h3>1099-NEC</h3>
            <p v-if="!necNeeded.length" class="subdued">Nobody was paid enough for a 1099-NEC (from the vendors marked as 1099 payees).</p>
            <table v-else class="Report">
              <tbody>
                <tr v-for="p in necNeeded" :key="p.id">
                  <td>{{ p.legalName ?? p.name }}<span v-if="p.missing.length" class="negative Small"> · no {{ p.missing.join(' or ') }}</span></td>
                  <td class="num">{{ money(p.paid) }}</td>
                </tr>
              </tbody>
            </table>

            <h3>Assets bought or sold</h3>
            <p v-if="!usAssets.length" class="subdued">None. Equipment and vehicles you'll depreciate go in an asset category.</p>
            <table v-else class="Report">
              <tbody>
                <tr v-for="a in usAssets" :key="a.id"><td>{{ a.name }} <span class="subdued">({{ a.kind === 'expense' ? 'bought' : 'sold' }}, {{ a.count }})</span></td><td class="num">{{ money(a.total) }}</td></tr>
              </tbody>
            </table>

            <template v-if="sales">
              <h3>Sales tax collected</h3>
              <table class="Report">
                <tbody>
                  <tr v-for="r in sales.byRate" :key="r.id ?? 'own'"><td>{{ r.name }} ({{ ratePercent(r.ratePpm) }}%)</td><td class="num">{{ money(r.taxCollected) }}</td></tr>
                  <tr class="Report__total"><td>Total, on {{ money(sales.totals.taxableSales) }} of taxable sales</td><td class="num">{{ money(sales.totals.taxCollected) }}</td></tr>
                </tbody>
              </table>
            </template>

            <p class="subdued Note">
              Your preparer may also ask for: bank and card statements, Forms 1099-K and 1099-NEC you received, receipts for
              assets (with the date first used), health insurance and retirement contributions, and last year's return.
            </p>
          </template>

          <!-- AU and NZ sections -->
          <template v-else-if="auNz">
            <template v-if="ret">
              <h3>{{ au ? 'Business schedule (P8)' : 'IR10 summary' }}</h3>
              <table class="Report">
                <tbody>
                  <tr v-for="l in ret.lines.filter((x) => x.kind === 'income')" :key="l.key"><td class="Line">{{ l.code }}</td><td>{{ l.label }}</td><td class="num">{{ money(l.total) }}</td></tr>
                  <tr class="Report__total"><td /><td>Total income</td><td class="num">{{ money(ret.totals.income) }}</td></tr>
                  <tr v-if="ret.totals.costOfSales"><td /><td>Cost of sales</td><td class="num">{{ money(ret.totals.costOfSales) }}</td></tr>
                  <tr v-for="l in ret.lines.filter((x) => x.kind === 'expense' && !x.costOfSales)" :key="l.key">
                    <td class="Line">{{ l.code }}</td>
                    <td>{{ l.label }}<span class="subdued Small"> · {{ [...l.categories.map((c) => c.name), ...l.notes].join(', ') }}</span></td>
                    <td class="num">{{ money(l.total) }}</td>
                  </tr>
                  <tr class="Report__total"><td /><td>Total expenses</td><td class="num">{{ money(ret.totals.expenses) }}</td></tr>
                  <tr class="Report__grand"><td /><td>Net profit or loss</td><td class="num">{{ money(ret.totals.net) }}</td></tr>
                </tbody>
              </table>
            </template>

            <h3>Car</h3>
            <p v-if="!car?.distanceTenths" class="subdued">No trips logged.</p>
            <p v-else>
              {{ dist(car.distanceTenths) }} business km in {{ car.trips.length }} trips<template v-if="carTotal"> of {{ dist(carTotal) }} km in all</template><template v-if="car.vehicles.length > 1"> across {{ car.vehicles.length }} vehicles</template><template v-if="car.businessPct != null"> ({{ car.businessPct }}% business use)</template>.
              Claimed {{ car.method === 'rate' ? `at the ${au ? 'cents per km' : 'kilometre'} rate: ${money(car.claim.deduction)}` : 'as actual costs at the business share' }}.
            </p>

            <h3>{{ au ? 'PAYG instalments paid' : 'Provisional tax paid' }}</h3>
            <p v-if="!instalments?.payments.length" class="subdued">None recorded.</p>
            <table v-else class="Report">
              <tbody>
                <tr v-for="p in instalments.payments" :key="p.id"><td>{{ formatDay(p.date) }}</td><td class="subdued">{{ p.memo }}</td><td class="num">{{ money(p.amount) }}</td></tr>
                <tr class="Report__total"><td colspan="2">Total</td><td class="num">{{ money(instalments.totalPaid) }}</td></tr>
              </tbody>
            </table>

            <template v-if="withheld">
              <h3>Tax withheld by clients</h3>
              <p v-if="!withheld.total" class="subdued">None recorded.</p>
              <table v-else class="Report">
                <tbody>
                  <tr v-for="c in withheld.byClient" :key="c.id"><td>{{ c.name }}</td><td class="num">{{ money(c.amount) }}</td></tr>
                  <tr class="Report__total"><td>Total (IR3 schedular payments, Box 12A)</td><td class="num">{{ money(withheld.total) }}</td></tr>
                </tbody>
              </table>
            </template>

            <template v-if="tpar">
              <h3>TPAR contractors</h3>
              <p v-if="!tparPaid.length" class="subdued">None paid this year.</p>
              <table v-else class="Report">
                <tbody>
                  <tr v-for="p in tparPaid" :key="p.id">
                    <td>{{ p.legalName ?? p.name }}<span v-if="p.missing.length" class="negative Small"> · no {{ p.missing.join(' or ') }}</span></td>
                    <td class="num">{{ money(p.gross) }}</td>
                  </tr>
                </tbody>
              </table>
            </template>

            <h3>Assets bought</h3>
            <p v-if="!auNzAssets?.assets.length" class="subdued">None in the equipment or asset categories.</p>
            <template v-else>
              <table class="Report">
                <tbody>
                  <tr v-for="(a, i) in auNzAssets.assets" :key="i">
                    <td>{{ formatDay(a.date) }}</td>
                    <td>{{ a.memo || a.category }}<span class="subdued Small"> · {{ a.contact ?? a.category }}</span></td>
                    <td>{{ a.writeOff ? (au ? 'Write off now' : 'Low-value, expense it') : 'Depreciate' }}</td>
                    <td class="num">{{ money(a.cost) }}</td>
                  </tr>
                </tbody>
              </table>
              <p class="subdued Small">
                {{ au ? `Instant asset write-off: each asset under ${money(auNzAssets.limit)}, first used or installed this year (turnover under $10 million).`
                  : `Low-value assets: ${money(auNzAssets.limit)} or less. New assets first used from 22 May 2025 may also get Investment Boost (20%).` }}
              </p>
            </template>
            <p class="subdued Small no-print">
              Depreciation on everything you own is worked out in the <a href="#" @click.prevent="router.push('/assets')">asset register</a>.
            </p>

            <p class="subdued Note">
              <template v-if="au">Your agent may also ask for: bank statements, PAYG payment summaries, receipts for assets, your logbook, super contributions, private health insurance and last year's notice of assessment.</template>
              <template v-else>Your accountant may also ask for: bank statements, receipts for assets, your vehicle logbook, ACC invoices, home office measurements and last year's assessment.</template>
            </p>
          </template>

          <!-- General + UK / CA / IN year-end pack -->
          <template v-else>
            <template v-if="(gb || ca) && ret">
              <h3>{{ gb ? 'Self-employment summary (SA103)' : 'Business statement (T2125)' }}</h3>
              <table class="Report">
                <tbody>
                  <tr v-for="l in ret.lines.filter((x) => x.kind === 'income')" :key="l.key"><td class="Line">{{ l.code }}</td><td>{{ l.label }}</td><td class="num">{{ money(l.total) }}</td></tr>
                  <tr class="Report__total"><td /><td>Total income</td><td class="num">{{ money(ret.totals.income) }}</td></tr>
                  <tr v-if="ret.totals.costOfSales"><td /><td>Cost of sales</td><td class="num">{{ money(ret.totals.costOfSales) }}</td></tr>
                  <tr v-for="l in ret.lines.filter((x) => x.kind === 'expense' && !x.costOfSales)" :key="l.key">
                    <td class="Line">{{ l.code }}</td>
                    <td>{{ l.label }}<span class="subdued Small"> · {{ [...l.categories.map((c) => c.name), ...l.notes].join(', ') }}</span></td>
                    <td class="num">{{ money(l.total) }}</td>
                  </tr>
                  <tr class="Report__total"><td /><td>Total expenses</td><td class="num">{{ money(ret.totals.expenses) }}</td></tr>
                  <tr class="Report__grand"><td /><td>Net profit or loss</td><td class="num">{{ money(ret.totals.net) }}</td></tr>
                </tbody>
              </table>
              <p v-if="ukEst" class="subdued Small">
                Rough UK tax estimate (England, Wales &amp; NI, sole income): Income Tax {{ money(ukEst.incomeTax) }} + Class 4 NIC {{ money(ukEst.class4Nic) }} = {{ money(ukEst.total) }}.
              </p>
            </template>

            <template v-if="(gb || ca) && car">
              <h3>{{ gb ? 'Mileage' : 'Vehicle trips' }}</h3>
              <p v-if="!car.distanceTenths" class="subdued">No trips logged.</p>
              <p v-else>
                {{ dist(car.distanceTenths) }} business {{ gb ? 'miles' : 'km' }} in {{ car.trips.length }} trips.
                At the {{ gb ? 'HMRC mileage rate' : 'CRA per-km rate' }}: {{ money(car.claim.deduction) }}.
              </p>
            </template>

            <template v-if="ca && t4a">
              <h3>T4A contractors (Box 048)</h3>
              <p v-if="!t4aOver.length" class="subdued">No flagged contractors paid $500 or more this year.</p>
              <table v-else class="Report">
                <tbody>
                  <tr v-for="p in t4aOver" :key="p.id">
                    <td>{{ p.legalName ?? p.name }}<span v-if="p.missing.length" class="negative Small"> · missing {{ p.missing.join(', ') }}</span></td>
                    <td class="num">{{ money(p.net) }}</td>
                  </tr>
                </tbody>
              </table>
            </template>

            <template v-if="ind && in44">
              <h3>Section 44ADA presumptive taxation</h3>
              <table class="Report">
                <tbody>
                  <tr><td>Gross receipts (accrual)</td><td class="num">{{ money(in44.grossReceipts) }}</td></tr>
                  <tr><td>Cash receipts</td><td class="num">{{ money(in44.cashReceipts) }}</td></tr>
                  <tr><td>Presumptive taxable profit (50%)</td><td class="num">{{ money(in44.presumptiveProfit) }}</td></tr>
                  <tr class="Report__total"><td>Actual P&amp;L net profit</td><td class="num">{{ money(in44.actualProfit) }}</td></tr>
                </tbody>
              </table>
            </template>

            <template v-if="ind && inTds">
              <h3>TDS receivable (Form 26AS / AIS)</h3>
              <p v-if="!inTds.total" class="subdued">No TDS deductions recorded in this financial year.</p>
              <table v-else class="Report">
                <tbody>
                  <tr v-for="c in inTds.byClient" :key="c.contactName">
                    <td>{{ c.contactName }}<span v-if="c.gstin" class="subdued Small"> · {{ c.gstin }}</span></td>
                    <td class="num">{{ money(c.tdsTotal) }}</td>
                  </tr>
                  <tr class="Report__total"><td>Total TDS deducted</td><td class="num">{{ money(inTds.total) }}</td></tr>
                </tbody>
              </table>
            </template>

            <template v-if="pnl">
              <h3>Profit & Loss</h3>
              <table class="Report">
                <tbody>
                  <tr v-for="r in pnl.income" :key="r.id"><td>{{ r.name }}</td><td class="num">{{ money(r.total) }}</td></tr>
                  <tr class="Report__total"><td>Total income</td><td class="num">{{ money(pnl.totals.income) }}</td></tr>
                  <tr v-for="r in pnl.expense" :key="r.id"><td>{{ r.name }}</td><td class="num">{{ money(r.total) }}</td></tr>
                  <tr class="Report__total"><td>Total expenses</td><td class="num">{{ money(pnl.totals.expense) }}</td></tr>
                  <tr class="Report__grand"><td>Net profit or loss</td><td class="num">{{ money(pnl.totals.net) }}</td></tr>
                </tbody>
              </table>
            </template>

            <template v-if="bs">
              <h3>Balance Sheet (as at {{ formatDay(range.to) }})</h3>
              <table class="Report">
                <tbody>
                  <tr class="Report__total"><td>Total assets</td><td class="num">{{ money(bs.totals.assets) }}</td></tr>
                  <tr class="Report__total"><td>Total liabilities</td><td class="num">{{ money(bs.totals.liabilities) }}</td></tr>
                  <tr class="Report__grand"><td>Total equity</td><td class="num">{{ money(bs.totals.equity) }}</td></tr>
                </tbody>
              </table>
            </template>

            <p class="subdued Note">
              Saving files exports {{ gb ? 'SA103, mileage, assets, ' : ca ? 'T2125, vehicle trips, T4A, assets, ' : ind ? 'Section 44ADA, TDS receivable, ' : '' }}Profit &amp; Loss, Balance Sheet, Trial Balance and every transaction for the year as CSV files for your accountant.
            </p>
          </template>
        </div>
      </CardSection>
    </Card>
  </Page>
</template>

<style scoped>
.Controls {
  display: flex;
  align-items: flex-end;
  gap: 16px;
  margin-bottom: 16px;
}

.Controls > :first-child {
  min-width: 160px;
}

.Gap {
  margin-bottom: 16px;
}

.Gap p {
  margin: 0;
}

.Loading {
  opacity: 0.6;
  transition: opacity 0.15s;
}

h3 {
  margin: 24px 0 8px;
  font-size: 15px;
}

.Line {
  width: 56px;
}

.Small {
  font-size: 12px;
}

.negative {
  color: var(--octans-text-error);
}

.Note {
  margin: 24px 0 0;
  font-size: 12px;
}
</style>
