<script setup lang="ts">
// The books' tax return for a period: the Australian BAS or the NZ GST
// return. The boxes, totals and wording come from the form (taxReturns.ts);
// this screen picks the period, takes the hand-typed boxes, and saves,
// lodges (which locks the period) and records the payment.
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  Badge,
  Banner,
  Button,
  Card,
  CardSection,
  DataTable,
  DatePicker,
  FormLayout,
  Modal,
  ModalSection,
  Page,
  SegmentedControl,
  Select,
  TextField,
  confirmModal,
  toast,
  type DataTableColumnType,
} from '@octans/ui';
import { api, errorMessage, type Basis, type Category, type TaxReturn, type TaxReturnDetailRow, type TaxReturnReport } from '../lib/api';
import { csvMoney, saveCsv } from '../lib/csv';
import { addDays, formatDay, today } from '../lib/dates';

import { formatMoney, parseMoney, toInput } from '../lib/money';
import { booksTaxPeriods } from '../lib/periods';
import { printElement } from '../lib/print';
import BasForm from '../components/BasForm.vue';
import { booksProfile, session } from '../lib/session';
import { INDIRECT_TAX_KEY, taxCodeLabel, type TaxCode } from '../shared/tax';
import { taxReturnDue } from '../shared/dueDates';
import { buildMtdVatBridgeCsv } from '../shared/mtdVat';
import { incomeYearOf } from '../shared/incomeYear';
import {
  ADJUSTMENT_MAP,
  rulesById,
  rulesFor,
  adjustmentGst,
  adjustmentTotals,
  isReturnKind,
  threeTwentyThirds,
  type Adjustment,
  type AdjustmentContext,
  type AdjustmentType,
  type ReturnFigures,
  type ReturnInputs,
  type ReturnKind,
} from '../shared/taxReturns';

const router = useRouter();
const books = computed(() => session.books!);
const money = (v: number) => formatMoney(v, books.value.currency);
const profile = computed(() => booksProfile());
const taxName = computed(() => profile.value.tax?.name ?? 'GST');
const kind = computed<ReturnKind>(() => {
  const report = profile.value.tax?.report;
  return isReturnKind(report) ? report : 'bas';
});
/** The rules for this period; a saved return keeps the ones it was worked out with. */
const ruling = computed(() =>
  saved.value?.rules
    ? { rules: rulesById(kind.value, saved.value.rules, saved.value.periodEnd), status: lodged.value ? ('checked' as const) : rulesFor(kind.value, period.value.to).status }
    : rulesFor(kind.value, period.value?.to ?? today()),
);
const form = computed(() => ruling.value.rules.form);
const formFor = (r: TaxReturn) => rulesById(kind.value, r.rules, r.periodEnd).form;
/** The BAS is lodged in whole dollars (the ATO says to drop the cents); the NZ return in dollars and cents. */
const boxMoney = (cents: number) =>
  form.value.wholeDollars
    ? formatMoney(Math.trunc(cents / 100) * 100, books.value.currency).replace(/\.00$/, '')
    : formatMoney(cents, books.value.currency);

const periods = computed(() => booksTaxPeriods(books.value, 12));
const periodKey = ref('');
const period = computed(() => periods.value.find((p) => p.from === periodKey.value) ?? periods.value[0]);
const periodOptions = computed(() =>
  periods.value.map((p) => {
    const ret = returns.value.find((r) => r.periodStart === p.from);
    return {
      label: p.label,
      value: p.from,
      description: ret?.status === 'lodged' ? 'Lodged' : ret ? 'Draft saved' : p.current ? 'In progress' : undefined,
    };
  }),
);

const basis = ref<Basis>(profile.value.tax?.accrualOnly ? 'accrual' : books.value.taxBasis);
const report = ref<TaxReturnReport | null>(null);
const returns = ref<TaxReturn[]>([]);
const loading = ref(false);
const saving = ref(false);
const sheet = ref<HTMLElement | null>(null);
const formSheet = ref<HTMLElement | null>(null);

// The BAS shows as the table of boxes, or laid out like the ATO's statement. Kept between visits.
const VIEW_KEY = 'basView';
const view = ref<'table' | 'form'>('table');
const showForm = computed(() => kind.value === 'bas' && view.value === 'form');
void tiny.store.get(VIEW_KEY).then((v) => { if (v === 'form') view.value = 'form'; }).catch(() => {});
watch(view, (v) => void tiny.store.set(VIEW_KEY, v).catch(() => {}));
const formPeriod = computed(() => (period.value ? `${period.value.label} (${formatDay(period.value.from)} – ${formatDay(period.value.to)})` : ''));
const formStatus = computed(() =>
  lodged.value ? `Lodged${saved.value?.lodgedAt ? ` ${formatDay(saved.value.lodgedAt.slice(0, 10))}` : ''}` : saved.value ? 'Draft, not lodged' : 'Not lodged',
);
/** The hand-typed boxes, as typed. */
const typed = ref<Record<string, string>>({});

const saved = computed(() => returns.value.find((r) => r.periodStart === period.value?.from) ?? null);
const lodged = computed(() => saved.value?.status === 'lodged');
/** A lodged return shows what was lodged, not today's numbers. */
const figures = computed<ReturnFigures | null>(() => (lodged.value ? saved.value!.figures : report.value?.figures ?? null));

const inputs = computed<ReturnInputs>(() =>
  lodged.value
    ? saved.value!.inputs
    : {
        ...Object.fromEntries(form.value.inputs.map((i) => [i.key, parseMoney(typed.value[i.key] || '0', books.value.currency) ?? 0])),
        ...(form.value.adjustments ? adjustmentTotals(adjustments.value, context.value) : {}),
      },
);
const rows = computed(() => (figures.value ? form.value.rows(figures.value, inputs.value) : []));
/** Positive to pay, negative for a refund. */
const net = computed(() => (figures.value ? form.value.net(figures.value, inputs.value) : 0));

/** Australia: this quarter's PAYG instalment, from the PAYG instalments page, for T7. */
const paygT7 = ref<number | null>(null);
async function loadPayg() {
  paygT7.value = null;
  const p = period.value;
  if (kind.value !== 'bas' || !p) return;
  const r = await api.paygReport({ year: incomeYearOf(p.to, books.value.fiscalYearStart), today: today() }).catch(() => null);
  const q = r?.quarters.find((x) => x.from === p.from && x.to === p.to);
  paygT7.value = q?.amount || null;
  if (paygT7.value && !saved.value && !typed.value.t7) typed.value = { ...typed.value, t7: toInput(paygT7.value, books.value.currency) };
}

/** When the return is due for this country and period. */
const dueDate = computed(() =>
  !period.value ? null : taxReturnDue(books.value.country, period.value.from, period.value.to, { basLodgment: books.value.basLodgment, homeState: books.value.homeState }),
);
const returnTitle = computed(() => (form.value.kind === 'generic-tax' ? `${taxName.value} summary` : form.value.title));
const pageTitle = computed(() => (form.value.kind === 'bas' ? 'BAS & GST' : returnTitle.value));

async function load() {
  if (!period.value) return;
  loading.value = true;
  try {
    [report.value, returns.value] = await Promise.all([
      api.taxReturnReport({ from: period.value.from, to: period.value.to, basis: basis.value }),
      api.listTaxReturns(),
    ]);
    await loadPayg();
  } catch (e) {
    toast({ title: errorMessage(e), tone: 'error' });
  } finally {
    loading.value = false;
  }
}

// Switching periods picks up whatever was saved for it. Keyed on which return
// it is: a reload (after switching basis) makes a new object, and mustn't wipe
// what's been typed or switch the basis back.
watch(() => `${period.value?.from ?? ''}|${saved.value?.id ?? ''}`, () => {
  const s = saved.value;
  adjustments.value = (s?.adjustments ?? []).map(({ gst: _, ...a }) => a);
  typed.value = Object.fromEntries(
    form.value.inputs.map((i) => [i.key, s?.inputs[i.key] ? toInput(s.inputs[i.key], books.value.currency) : '']),
  );
  if (s) basis.value = s.basis;
});
watch([periodKey, basis], load);
onMounted(() => {
  if (form.value.adjustments) void api.listCategories().then((c) => (categories.value = c));
  periodKey.value = (periods.value.find((p) => !p.current) ?? periods.value[0]).from;
});

const unchecked = computed(() => !lodged.value && ruling.value.status !== 'checked');

async function save(lodge: boolean) {
  if (lodge) {
    const ok = await confirmModal({
      title: `Mark ${period.value.label} as lodged?`,
      content:
        (unchecked.value
          ? `This version of Tiny Tally hasn't been checked against the ${form.value.short} rules for this period. ` +
            `Only go ahead if you've checked the figures against ${form.value.authority}'s current guidance yourself. `
          : '') +
        `Do this once you have filed it with ${form.value.authority} (${form.value.lodgeWhere}). Transactions and invoices up to ` +
        `${formatDay(period.value.to)} will be locked so the figures can't drift. You can reopen it later if you need to amend.`,
      primaryActionLabel: unchecked.value ? "I've checked them, mark as lodged" : 'Mark as lodged',
      secondaryActionLabel: 'Cancel',
    });
    if (!ok) return;
  }
  saving.value = true;
  try {
    session.books = (await api.saveTaxReturn({
      periodStart: period.value.from,
      periodEnd: period.value.to,
      basis: basis.value,
      inputs: inputs.value,
      adjustments: adjustments.value,
      acknowledged: lodge && unchecked.value,
      lodge,
    })) as typeof session.books;
    toast({ title: lodge ? `${form.value.short} marked as lodged` : 'Draft saved', tone: 'success' });
    await load();
  } catch (e) {
    toast({ title: errorMessage(e), tone: 'error' });
  } finally {
    saving.value = false;
  }
}

async function reopen() {
  const ok = await confirmModal({
    title: `Reopen this ${form.value.short}?`,
    content: `The period unlocks so you can fix transactions. Remember to file an amendment with ${form.value.authority} if the figures change.`,
    primaryActionLabel: 'Reopen',
    secondaryActionLabel: 'Cancel',
  });
  if (!ok) return;
  try {
    session.books = await api.reopenTaxReturn(saved.value!.id);
    toast({ title: `${form.value.short} reopened` });
    await load();
  } catch (e) {
    toast({ title: errorMessage(e), tone: 'error' });
  }
}

// ---- NZ GST adjustments (IR372) -----------------------------------------------
// They fill in Boxes 9 and 13. Shares of GST claimed are worked out from the
// period's purchases (entertainment from the year to date).

const adjustments = ref<Adjustment[]>([]);
const context = computed<AdjustmentContext>(() => report.value?.context ?? { period: {}, yearToDate: {} });
const categories = ref<Category[]>([]);
const categoryName = (id: number | null | undefined) => categories.value.find((c) => c.id === id)?.name ?? 'a deleted category';
/** Lodged returns show the GST each adjustment came to when it was lodged. */
const adjustmentRows = computed(() =>
  (lodged.value ? saved.value!.adjustments : adjustments.value).map((a, i) => ({
    i,
    a,
    def: ADJUSTMENT_MAP[a.type],
    gst: lodged.value ? a.gst ?? 0 : adjustmentGst(a, context.value),
  })),
);

function describe(a: Adjustment) {
  const def = ADJUSTMENT_MAP[a.type];
  if (def?.how === 'percent') {
    const base = (def.yearToDate ? context.value.yearToDate : context.value.period)[a.categoryId ?? -1] ?? 0;
    return `${def.fixedPercent ?? a.percent}% of ${money(threeTwentyThirds(base))} GST claimed on ${categoryName(a.categoryId)}${def.yearToDate ? ' this year' : ''}`;
  }
  if (def?.how === 'inclusive') return `3/23 of ${money(a.amount ?? 0)}`;
  return 'GST amount';
}

const adjusting = ref(false);
const adjustIndex = ref<number | null>(null);
const adj = ref({ type: 'private-use' as AdjustmentType, description: '', amount: '', categoryId: null as number | null, percent: '' });
const adjError = ref<string | null>(null);
const adjDef = computed(() => ADJUSTMENT_MAP[adj.value.type]);
const adjTypeOptions = computed(() =>
  (form.value.adjustments ?? []).map((d) => ({ label: `Box ${d.box}: ${d.label}`, value: d.type, description: d.help })),
);
const adjCategoryOptions = computed(() =>
  categories.value.filter((c) => c.kind === 'expense' && c.class === 'pnl' && !c.archived).map((c) => ({ label: c.path, value: c.id })),
);
/** The adjustment being edited, as it would be saved. */
const adjDraft = computed<Adjustment>(() => ({
  type: adj.value.type,
  description: adj.value.description.trim(),
  ...(adjDef.value?.how === 'percent'
    ? { categoryId: adj.value.categoryId, percent: adjDef.value.fixedPercent ?? Number(adj.value.percent) }
    : { amount: parseMoney(adj.value.amount, books.value.currency) ?? 0 }),
}));

function openAdjustment(i?: number) {
  adjError.value = null;
  adjustIndex.value = i ?? null;
  const a = i === undefined ? null : adjustments.value[i];
  adj.value = {
    type: a?.type ?? 'private-use',
    description: a?.description ?? '',
    amount: a?.amount ? toInput(a.amount, books.value.currency) : '',
    categoryId: a?.categoryId ?? null,
    percent: a?.percent != null ? String(a.percent) : '',
  };
  adjusting.value = true;
}

function saveAdjustment() {
  const d = adjDraft.value;
  const def = adjDef.value;
  if (def.how === 'percent' && !d.categoryId) adjError.value = 'Choose the category the GST was claimed on.';
  else if (def.how === 'percent' && !(d.percent! > 0 && d.percent! <= 100)) adjError.value = 'Enter a percentage between 0 and 100.';
  else if (def.how !== 'percent' && !(d.amount! > 0)) adjError.value = 'Enter an amount.';
  else adjError.value = null;
  if (adjError.value) return;
  if (adjustIndex.value === null) adjustments.value.push(d);
  else adjustments.value[adjustIndex.value] = d;
  adjusting.value = false;
}

function removeAdjustment(i: number) {
  adjustments.value.splice(i, 1);
}

// ---- paying ----------------------------------------------------------------------
// Payments and refunds go to the tax categories, which stay off Profit & Loss
// and off the return itself.

const paying = ref(false);
const pay = ref({ amount: '', date: today(), accountId: null as number | null });
const payError = ref<string | null>(null);
const payAccounts = ref<{ label: string; value: number }[]>([]);
const refund = computed(() => net.value < 0);

async function openPay() {
  payError.value = null;
  const accounts = await api.listAccounts();
  payAccounts.value = accounts.filter((a) => !a.archived && !a.holds).map((a) => ({ label: a.name, value: a.id }));
  const due = dueDate.value ?? addDays(period.value!.to, 28);
  pay.value = {
    amount: toInput(Math.abs(net.value), books.value.currency),
    date: due < today() ? due : today(),
    accountId: payAccounts.value[0]?.value ?? null,
  };
  paying.value = true;
}

async function savePay() {
  const amount = parseMoney(pay.value.amount, books.value.currency);
  if (!amount || amount <= 0 || !pay.value.accountId) {
    payError.value = 'Enter the amount and account.';
    return;
  }
  const cats = await api.listCategories();
  const kind = refund.value ? 'income' : 'expense';
  const cat =
    cats.find((c) => c.kind === kind && c.class === 'tax' && c.reportLine === INDIRECT_TAX_KEY && !c.archived) ??
    cats.find((c) => c.kind === kind && c.class === 'tax' && /gst|bas|vat|sales tax/i.test(c.name) && !c.archived) ??
    cats.find((c) => c.kind === kind && c.class === 'tax' && !c.archived);
  if (!cat) {
    payError.value = `Add a ${kind} category with the type “Tax payment or refund” first (Categories).`;
    return;
  }
  try {
    await api.saveEntry({
      date: pay.value.date,
      kind,
      amount,
      accountId: pay.value.accountId,
      categoryId: cat.id,
      memo: `${form.value.short} ${period.value!.label}`,
    });
    paying.value = false;
    toast({ title: refund.value ? 'Refund recorded' : 'Payment recorded', content: `Saved under ${cat.name}. It doesn't count as an expense.`, tone: 'success' });
  } catch (e) {
    payError.value = errorMessage(e);
  }
}

// ---- detail ------------------------------------------------------------------

const labelFilter = ref<string>('all');
const detailRows = computed(() =>
  (report.value?.detail ?? []).filter((r) => labelFilter.value === 'all' || r.labels.includes(labelFilter.value)),
);
const labelOptions = computed(() => [
  { label: 'All transactions', value: 'all' },
  ...form.value.filters.map((l) => ({ label: form.value.kind === 'nz-gst' || form.value.kind === 'uk-vat' ? `Box ${l}` : form.value.kind === 'ca-gst' ? `Line ${l}` : l, value: l })),
]);
const detailColumns = computed<DataTableColumnType[]>(() => [
  { key: 'date', label: 'Date', width: 110 },
  { key: 'memo', label: 'Description', minWidth: 200 },
  { key: 'taxCode', label: 'Tax code', width: 140, format: (v) => taxCodeLabel(profile.value.tax, v as TaxCode) },
  { key: 'labels', label: 'Boxes', width: 140, format: (v) => (v as string[]).join(', ') },
  { key: 'gross', label: 'Amount', width: 120 },
  { key: 'tax', label: taxName.value, width: 100 },
]);

function openRow(r: TaxReturnDetailRow) {
  if (r.invoiceId) void router.push(`/invoices/${r.invoiceId}`);
}

/** India: GSTR-1 structured JSON for the GST Offline Tool. */
async function exportGstr1Json() {
  if (!period.value) return;
  try {
    const res = await api.gstr1Report({ from: period.value.from, to: period.value.to });
    const path = await tiny.dialog.saveFile({
      name: `GSTR1-${res.fp}.json`,
      types: ['json'],
    });
    if (!path) return;
    await api.writeText(path, JSON.stringify(res.json, null, 2));
    toast({
      title: 'GSTR-1 JSON saved',
      content: res.warnings.length
        ? `${res.warnings.length} warning(s): ${res.warnings[0]}`
        : `B2B: ${res.summary.b2bCount}, B2CL: ${res.summary.b2clCount}, B2CS: ${res.summary.b2csRows}, Nil/exempt: ${res.summary.nilRows}, Exports: ${res.summary.expCount}, HSN: ${res.summary.hsnRows}`,
      tone: res.warnings.length ? 'warning' : 'success',
    });
  } catch (e) {
    toast({ title: "Couldn't export GSTR-1 JSON", content: errorMessage(e), tone: 'error' });
  }
}

/** The boxes alone, for bridging software to send. */
function exportFigures() {
  if (!report.value) return;
  if (form.value.kind === 'uk-vat') {
    void saveCsv(`UK VAT MTD ${period.value.from} to ${period.value.to}`, buildMtdVatBridgeCsv({
      vatNumber: books.value.taxId,
      periodStart: period.value.from,
      periodEnd: period.value.to,
      rows: rows.value,
    }));
    return;
  }
  void saveCsv(`${form.value.short} figures ${period.value.from} to ${period.value.to}`, [
    ['Period start', 'Period end', 'Box', 'Description', 'Amount'],
    ...rows.value.filter((r) => !r.info).map((r) => [period.value.from, period.value.to, r.code, r.label, csvMoney(r.value)]),
  ]);
}

function exportCsv() {
  if (!report.value) return;
  void saveCsv(`${form.value.short} ${period.value.from} to ${period.value.to}`, [
    ['Date', 'Kind', 'Description', 'Contact', 'Category', 'Tax code', 'Boxes', `Amount (inc. ${taxName.value})`, taxName.value],
    ...report.value.detail.map((r) => [
      r.date,
      r.kind,
      r.memo ?? '',
      r.contactName ?? '',
      r.categoryName ?? '',
      taxCodeLabel(profile.value.tax, r.taxCode as TaxCode),
      r.labels.join(' '),
      csvMoney(r.gross),
      csvMoney(r.tax),
    ]),
  ]);
}

const historyHeads = computed(() => form.value.headline({}).map((h) => h.label));
</script>

<template>
  <Page
    :title="pageTitle"
    :breadcrumbs="[{ label: 'Reports', onAction: () => router.push('/reports') }]"
    size="fullWidth"
    :primary-action="form.exportsFigures
      ? { label: 'Export VAT figures', icon: 'mdi:file-delimited-outline', onAction: exportFigures }
      : { label: 'Export detail CSV', icon: 'mdi:file-delimited-outline', onAction: exportCsv }"
    :secondary-actions="[
      ...(kind === 'in-gst' ? [{ label: 'Export GSTR-1 JSON', icon: 'mdi:file-delimited-outline', onAction: exportGstr1Json }] : []),
      ...(form.exportsFigures ? [{ label: 'Export detail CSV', icon: 'mdi:file-delimited-outline', onAction: exportCsv }] : []),
      { label: 'Print / Save PDF', icon: 'mdi:printer-outline', onAction: () => printElement(showForm ? formSheet : sheet) },
    ]"
  >
    <Banner v-if="!books.taxEnabled" status="info" :title="`${taxName} is turned off`">
      Turn on “{{ profile.tax?.registered.label }}” in Settings to track {{ taxName }} and prepare your {{ form.short }}.
    </Banner>

    <div class="Controls">
      <Select v-model="periodKey" label="Period" :options="periodOptions" show-description />
      <div v-if="!profile.tax?.accrualOnly">
        <div class="Label">Accounting basis</div>
        <SegmentedControl
          v-model="basis"
          :disabled="lodged"
          :options="[{ label: 'Cash', value: 'cash' }, { label: 'Accrual', value: 'accrual' }]"
        />
      </div>
      <div v-if="kind === 'bas'">
        <div class="Label">Show as</div>
        <SegmentedControl v-model="view" :options="[{ label: 'Table', value: 'table' }, { label: 'Form', value: 'form' }]" />
      </div>
      <Badge v-if="lodged" status="success">Lodged {{ saved?.lodgedAt ? formatDay(saved.lodgedAt.slice(0, 10)) : '' }}</Badge>
      <Badge v-else-if="saved">Draft saved</Badge>
      <Badge v-else-if="period?.current" status="info">Period still running</Badge>
    </div>

    <Banner v-if="unchecked" status="warning" :title="`These ${form.short} rules haven't been checked for this period`">
      {{ ruling.status === 'before'
        ? `Tiny Tally works this return out with ${ruling.rules.name}, which applies from ${formatDay(ruling.rules.from)}. Earlier periods may have used different rules.`
        : `Tiny Tally has been checked against the rules for periods ending up to ${formatDay(ruling.rules.checkedUntil)}. Update the app before lodging, or check the figures against ${form.authority}'s current guidance yourself.` }}
    </Banner>

    <Banner v-if="report && report.untagged && !lodged" status="warning" title="Some transactions have no tax code">
      {{ report.untagged }} transaction{{ report.untagged === 1 ? '' : 's' }} in this period aren't on the {{ form.short }}. Give their categories a tax code in
      <a href="#/categories">Categories</a>.
    </Banner>

    <div class="Grid">
      <Card>
        <CardSection>
          <div v-if="showForm && figures" class="FormView" :class="{ Loading: loading }">
            <p v-if="!lodged && form.inputs.length" class="subdued Small no-print FormView__hint">
              Wages (W1, W2) and the PAYG instalment (T7) are typed in on the table view.
            </p>
            <div ref="formSheet">
              <BasForm
                :rows="rows"
                :business="books.name"
                :abn="books.taxId"
                :period="formPeriod"
                :due="dueDate && !lodged ? formatDay(dueDate) : null"
                :basis="basis"
                :status="formStatus"
                :prepared="formatDay(today())"
              />
            </div>
          </div>
          <div v-show="!showForm" ref="sheet" class="Sheet" :class="{ Loading: loading }">
            <div class="ReportHead">
              <h2>{{ books.name }}: {{ returnTitle }}</h2>
              <p>
                {{ period ? `${period.label} · ${formatDay(period.from)} – ${formatDay(period.to)}` : '' }}{{ dueDate && !lodged ? ` · due ${formatDay(dueDate)}` : '' }}
                · {{ basis === 'cash' ? 'Cash' : 'Accrual' }} basis
                <template v-if="books.taxId"> · {{ profile.taxId.label }} {{ books.taxId }}</template>
              </p>
            </div>

            <table v-if="figures" class="Report">
              <tbody>
                <template v-for="r in rows" :key="r.code">
                  <tr v-if="r.section" class="Report__section" :class="{ Report__info: r.info }"><td colspan="3">{{ r.section }}</td></tr>
                  <tr :class="{ Report__grand: r.grand, Report__info: r.info }">
                    <td class="Code">{{ r.code }}</td>
                    <td>
                      {{ r.label }} <span v-if="r.help" class="subdued Small">{{ r.help }}</span>
                      <span v-if="r.input === 't7' && paygT7 && !lodged" class="subdued Small no-print">From PAYG instalments: {{ formatMoney(paygT7, books.currency) }}</span>
                    </td>
                    <td class="num">
                      <TextField inputmode="decimal" v-if="r.input && !lodged" v-model="typed[r.input]" align="right" placeholder="0" class="no-print Input" />
                      <template v-else>{{ boxMoney(r.value) }}</template>
                    </td>
                  </tr>
                </template>
              </tbody>
            </table>
            <table v-if="figures && report?.byRate?.length" class="Report ByRate">
              <thead>
                <tr><th>{{ taxName }} rate</th><th class="num">Taxable sales</th><th class="num">{{ taxName }} on sales</th><th class="num">Purchases</th><th class="num">{{ form.kind === 'uk-vat' ? 'Reclaimed' : 'Credits' }}</th></tr>
              </thead>
              <tbody>
                <tr v-for="r in report.byRate" :key="r.ratePpm">
                  <td>{{ r.ratePpm / 10_000 }}%</td>
                  <td class="num">{{ boxMoney(r.sales) }}</td>
                  <td class="num">{{ boxMoney(r.salesTax) }}</td>
                  <td class="num">{{ boxMoney(r.purchases) }}</td>
                  <td class="num">{{ boxMoney(r.credit) }}</td>
                </tr>
              </tbody>
            </table>
            <p class="subdued Note">{{ form.note }}</p>
            <p class="subdued Note">Worked out with {{ ruling.rules.name }}: checked against {{ ruling.rules.checkedAgainst }}.</p>
          </div>
        </CardSection>
        <CardSection v-if="figures">
          <div class="Actions">
            <template v-if="lodged">
              <Button v-if="net !== 0" type="primary" icon="mdi:bank-transfer" @click="openPay">
                {{ refund ? 'Record the refund' : `Record payment to ${form.authority}` }}
              </Button>
              <Button @click="reopen">Reopen to amend</Button>
            </template>
            <template v-else>
              <Button :loading="saving" @click="save(false)">Save draft</Button>
              <Button type="primary" :disabled="saving || period?.current" @click="save(true)">Mark as lodged…</Button>
              <span v-if="period?.current" class="subdued Small">You can lodge once the period has ended.</span>
            </template>
          </div>
        </CardSection>
      </Card>

      <Card title="How this works">
        <CardSection>
          <ol class="Steps">
            <li v-for="step in form.steps" :key="step">{{ step }}</li>
            <li>Come back and <strong>mark it as lodged</strong>. That locks the period so the numbers can't change underneath you.</li>
          </ol>
          <p class="subdued Small">
            Tiny Tally works the figures out from your transactions' tax codes. It doesn't lodge for you. Check with your
            accountant if you're unsure about anything.
          </p>
        </CardSection>
      </Card>
    </div>

    <Card v-if="form.adjustments" title="GST adjustments" class="Detail">
      <CardSection>
        <p class="subdued Small Hint">
          From IRD's calculation sheet (IR372). Debit adjustments add to Box 9, credit adjustments to Box 13. Keep
          a note of how you worked each one out.
        </p>
        <table v-if="adjustmentRows.length" class="Report">
          <thead>
            <tr><th class="Code">Box</th><th>Adjustment</th><th>Worked out as</th><th class="num">GST</th><th v-if="!lodged" /></tr>
          </thead>
          <tbody>
            <tr v-for="r in adjustmentRows" :key="r.i">
              <td class="Code">{{ r.def?.box }}</td>
              <td>{{ r.def?.label ?? r.a.type }}<div v-if="r.a.description" class="subdued Small">{{ r.a.description }}</div></td>
              <td class="subdued">{{ describe(r.a) }}</td>
              <td class="num">{{ money(r.gst) }}</td>
              <td v-if="!lodged" class="num RowActions">
                <Button type="plain" size="small" icon="mdi:pencil-outline" tooltip="Edit" @click="openAdjustment(r.i)" />
                <Button type="plain" size="small" icon="mdi:close" tooltip="Remove" @click="removeAdjustment(r.i)" />
              </td>
            </tr>
          </tbody>
        </table>
        <p v-else class="subdued">No adjustments for this period.</p>
        <div v-if="!lodged" class="Actions AddAdj">
          <Button icon="mdi:plus" @click="openAdjustment()">Add adjustment</Button>
          <span v-if="adjustmentRows.length" class="subdued Small">Save the draft to keep them.</span>
        </div>
      </CardSection>
    </Card>

    <Card title="Transactions in this period" class="Detail">
      <CardSection>
        <Select v-model="labelFilter" :options="labelOptions" class="Filter" />
      </CardSection>
      <DataTable
        :columns="detailColumns"
        :rows="detailRows"
        :loading="loading"
        :empty-text="`No ${taxName} transactions in this period.`"
        @click-row="openRow"
      >
        <template #col:date="{ row }">{{ formatDay(row.date) }}</template>
        <template #col:memo="{ row }">
          <div>{{ row.memo || row.contactName || '—' }}</div>
          <div class="subdued Small">{{ [row.contactName, row.categoryName].filter(Boolean).join(' · ') }}</div>
        </template>
        <template #col:gross="{ row }">
          <span class="money" :class="{ subdued: row.kind === 'expense' }">{{ row.kind === 'expense' ? '−' : '' }}{{ money(row.gross) }}</span>
        </template>
        <template #col:tax="{ row }">
          <span class="money">{{ money(row.tax) }}</span>
        </template>
      </DataTable>
    </Card>

    <Card v-if="returns.length" title="History" class="Detail">
      <CardSection>
        <table class="Report">
          <thead>
            <tr>
              <th>Period</th>
              <th>Status</th>
              <th v-for="h in historyHeads" :key="h" class="num">{{ h }}</th>
              <th class="num">To pay</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="r in returns" :key="r.id" class="Clickable" @click="periodKey = r.periodStart">
              <td>{{ formatDay(r.periodStart) }} – {{ formatDay(r.periodEnd) }}</td>
              <td>
                <Badge :status="r.status === 'lodged' ? 'success' : undefined">{{ r.status === 'lodged' ? 'Lodged' : 'Draft' }}</Badge>
              </td>
              <td v-for="h in formFor(r).headline(r.figures)" :key="h.label" class="num">{{ boxMoney(h.value) }}</td>
              <td class="num">{{ boxMoney(formFor(r).net(r.figures, r.inputs)) }}</td>
            </tr>
          </tbody>
        </table>
      </CardSection>
    </Card>
    <Modal
      :visible="paying"
      :title="refund ? `Refund from ${form.authority}` : `Pay ${form.authority}`"
      :primary-action="{ label: refund ? 'Record refund' : 'Record payment', onAction: savePay }"
      :secondary-actions="[{ label: 'Cancel', onAction: () => (paying = false) }]"
      @close="paying = false"
    >
      <ModalSection>
        <FormLayout>
          <TextField inputmode="decimal" v-model="pay.amount" label="Amount" :prefix="books.currency" align="right" :error="payError" />
          <DatePicker v-model="pay.date" type="date" model-format="YYYY-MM-DD" :label="refund ? 'Date received' : 'Date paid'" />
          <Select v-model="pay.accountId" :label="refund ? 'Received into' : 'Paid from'" :options="payAccounts" />
        </FormLayout>
      </ModalSection>
    </Modal>
    <Modal
      :visible="adjusting"
      :title="adjustIndex === null ? 'Add a GST adjustment' : 'Edit GST adjustment'"
      :primary-action="{ label: adjustIndex === null ? 'Add' : 'Save', onAction: saveAdjustment }"
      :secondary-actions="[{ label: 'Cancel', onAction: () => (adjusting = false) }]"
      @close="adjusting = false"
    >
      <ModalSection>
        <FormLayout>
          <Select v-model="adj.type" label="Adjustment" :options="adjTypeOptions" show-description :help-text="adjDef?.help" />
          <template v-if="adjDef?.how === 'percent'">
            <Select v-model="adj.categoryId" label="Category the GST was claimed on" :options="adjCategoryOptions" />
            <TextField
              v-if="!adjDef.fixedPercent"
              v-model="adj.percent"
              :label="adj.type === 'exempt-use' ? 'Share used for exempt supplies' : 'Private share'"
              suffix="%"
              inputmode="decimal"
            />
          </template>
          <TextField
            inputmode="decimal"
            v-else
            v-model="adj.amount"
            :label="adjDef?.how === 'inclusive' ? 'Amount including GST' : 'GST amount'"
            :prefix="books.currency"
            align="right"
          />
          <TextField v-model="adj.description" label="Note (optional)" placeholder="e.g. Phone, 30% private" />
          <p class="Preview">
            Comes to <strong>{{ money(adjustmentGst(adjDraft, context)) }}</strong> of GST in Box {{ adjDef?.box }}.
          </p>
          <p v-if="adjError" class="Error">{{ adjError }}</p>
        </FormLayout>
      </ModalSection>
    </Modal>
  </Page>
</template>

<style scoped>
.FormView {
  padding: 16px;
  margin: -16px;
  background: var(--octans-surface-sunken);
}

.FormView__hint {
  max-width: 860px;
  margin: 0 auto 12px;
}

.ByRate {
  margin-top: 16px;
}

.Hint {
  margin: 0 0 12px;
}

.RowActions {
  white-space: nowrap;
}

.AddAdj {
  margin-top: 12px;
}

.Preview {
  margin: 0;
}

.Error {
  margin: 0;
  color: var(--octans-text-error);
}

.Controls {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 16px;
  margin-bottom: 16px;
}

.Controls > :first-child {
  min-width: 260px;
}

.Label {
  font-size: 13px;
  margin-bottom: 6px;
}

.Grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 300px;
  gap: 16px;
  align-items: start;
  margin-top: 16px;
}

@media (max-width: 1100px) {
  .Grid {
    grid-template-columns: 1fr;
  }
}

.Loading {
  opacity: 0.6;
}

.Code {
  width: 48px;
  font-weight: 700;
  color: var(--octans-text-subdued);
}

.Input {
  max-width: 140px;
  margin-left: auto;
}

.Small {
  font-size: 12px;
}

.Note {
  margin: 16px 0 0;
  font-size: 12px;
}

.Actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.Steps {
  margin: 0 0 12px;
  padding-left: 20px;
  display: grid;
  gap: 8px;
}

.Detail {
  margin-top: 16px;
}

.Filter {
  max-width: 220px;
}

.Clickable {
  cursor: pointer;
}

.Clickable:hover td {
  background: var(--octans-surface-hover);
}
</style>
