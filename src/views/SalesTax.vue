<script setup lang="ts">
// US sales tax collected for a filing period: the three numbers most state
// returns ask for, and the sales behind them. Nothing is lodged from here.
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
import { api, errorMessage, type Basis, type SalesTaxReport, type TaxReturn } from '../lib/api';
import { csvMoney, saveCsv } from '../lib/csv';
import { formatDay, today } from '../lib/dates';
import { formatMoney, parseMoney, ratePercent, toInput } from '../lib/money';
import { taxPeriods } from '../lib/periods';
import { printElement } from '../lib/print';
import { session } from '../lib/session';
import { INDIRECT_TAX_KEY, TAX_CODE_MAP } from '../shared/tax';
import { US_STATE_MAP } from '../shared/usStates';

type Row = SalesTaxReport['detail'][number];

const router = useRouter();
const books = computed(() => session.books!);
const money = (v: number) => formatMoney(v, books.value.currency);

const periods = computed(() => taxPeriods(books.value.taxPeriod, books.value.fiscalYearStart, 12));
const periodKey = ref('');
const period = computed(() => periods.value.find((p) => p.from === periodKey.value) ?? periods.value[0]);
const returns = ref<TaxReturn[]>([]);
const saved = computed(() => returns.value.find((r) => r.periodStart === period.value?.from) ?? null);
const lodged = computed(() => saved.value?.status === 'lodged');
const periodOptions = computed(() =>
  periods.value.map((p) => {
    const ret = returns.value.find((r) => r.periodStart === p.from);
    return {
      label: p.label,
      value: p.from,
      description: ret?.status === 'lodged' ? 'Filed' : ret ? 'Draft saved' : p.current ? 'In progress' : undefined,
    };
  }),
);
const basis = ref<Basis>(books.value.taxBasis);
const report = ref<SalesTaxReport | null>(null);
const loading = ref(false);
const saving = ref(false);
const sheet = ref<HTMLElement | null>(null);

async function load() {
  if (!period.value) return;
  loading.value = true;
  try {
    [report.value, returns.value] = await Promise.all([
      api.salesTaxReport({ from: period.value.from, to: period.value.to, basis: basis.value }),
      api.listTaxReturns(),
    ]);
  } finally {
    loading.value = false;
  }
}

// A period's saved return sets the basis once, when it's first shown: reloads
// (after switching basis) make a new object, which mustn't switch it back.
watch(
  () => `${period.value?.from ?? ''}|${saved.value?.id ?? ''}`,
  () => {
    if (saved.value) basis.value = saved.value.basis;
  },
);
watch([periodKey, basis], load);
onMounted(() => {
  periodKey.value = (periods.value.find((p) => !p.current) ?? periods.value[0]).from;
});

async function saveReturn(lodge: boolean) {
  if (lodge) {
    const ok = await confirmModal({
      title: `Mark ${period.value.label} as filed?`,
      content: `Do this once you have filed with your state. Transactions and invoices up to ${formatDay(period.value.to)} will be locked so the figures can't drift. You can reopen it later if you need to amend.`,
      primaryActionLabel: 'Mark as filed',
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
      inputs: {},
      lodge,
    })) as typeof session.books;
    toast({ title: lodge ? 'Sales tax period marked as filed' : 'Draft saved', tone: 'success' });
    await load();
  } catch (e) {
    toast({ title: errorMessage(e), tone: 'error' });
  } finally {
    saving.value = false;
  }
}

async function reopen() {
  const ok = await confirmModal({
    title: 'Reopen this sales tax period?',
    content: 'The period unlocks so you can fix transactions. Remember to file an amended return with your state if the figures change.',
    primaryActionLabel: 'Reopen',
    secondaryActionLabel: 'Cancel',
  });
  if (!ok) return;
  try {
    session.books = await api.reopenTaxReturn(saved.value!.id);
    toast({ title: 'Period reopened' });
    await load();
  } catch (e) {
    toast({ title: errorMessage(e), tone: 'error' });
  }
}

const paying = ref(false);
const pay = ref({ amount: '', date: today(), accountId: null as number | null });
const payError = ref<string | null>(null);
const payAccounts = ref<{ label: string; value: number }[]>([]);
const taxCollected = computed(() => (lodged.value ? saved.value!.figures.taxCollected ?? 0 : report.value?.totals.taxCollected ?? 0));

async function openPay() {
  payError.value = null;
  const accounts = await api.listAccounts();
  payAccounts.value = accounts.filter((a) => !a.archived && !a.holds).map((a) => ({ label: a.name, value: a.id }));
  pay.value = {
    amount: toInput(taxCollected.value, books.value.currency),
    date: today(),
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
  const cat =
    cats.find((c) => c.kind === 'expense' && c.class === 'tax' && c.reportLine === INDIRECT_TAX_KEY && !c.archived) ??
    cats.find((c) => c.kind === 'expense' && c.class === 'tax' && /sales tax/i.test(c.name) && !c.archived) ??
    cats.find((c) => c.kind === 'expense' && c.class === 'tax' && !c.archived);
  if (!cat) {
    payError.value = 'Add an expense category with the type "Tax payment or refund" first (Categories).';
    return;
  }
  try {
    await api.saveEntry({
      date: pay.value.date,
      kind: 'expense',
      amount,
      accountId: pay.value.accountId,
      categoryId: cat.id,
      memo: `Sales tax ${period.value!.label}`,
    });
    paying.value = false;
    toast({ title: 'Payment recorded', content: `Saved under ${cat.name}. It doesn't count as an expense.`, tone: 'success' });
  } catch (e) {
    payError.value = errorMessage(e);
  }
}

const figures = computed(() => {
  const t = lodged.value
    ? {
        totalSales: saved.value!.figures.totalSales ?? 0,
        taxableSales: saved.value!.figures.taxableSales ?? 0,
        nonTaxableSales: saved.value!.figures.nonTaxableSales ?? 0,
        taxCollected: saved.value!.figures.taxCollected ?? 0,
      }
    : report.value?.totals;
  if (!t) return [];
  return [
    { label: 'Total sales', value: t.totalSales, help: 'Everything you sold, before sales tax.' },
    {
      label: 'Taxable sales',
      value: t.taxableSales,
      help: (report.value?.byRate.length ?? 0) > 1 ? 'Sales you charged sales tax on, at any rate.' : `Sales you charged ${ratePercent(report.value?.byRate[0]?.ratePpm ?? books.value.taxRatePpm)}% on.`,
    },
    { label: 'Non-taxable sales', value: t.nonTaxableSales, help: 'Exempt, resale or out-of-state sales.' },
    { label: 'Sales tax collected', value: t.taxCollected, help: 'What you owe the state for this period.', strong: true },
  ];
});

const columns: DataTableColumnType[] = [
  { key: 'date', label: 'Date', width: 110 },
  { key: 'memo', label: 'Description', minWidth: 200 },
  { key: 'taxCode', label: 'Tax code', width: 130, format: (v) => (v ? TAX_CODE_MAP[v as keyof typeof TAX_CODE_MAP]?.label ?? v : 'None') },
  { key: 'taxRateName', label: 'Rate', width: 150, format: (v) => v ?? '' },
  { key: 'net', label: 'Sale', width: 120 },
  { key: 'tax', label: 'Sales tax', width: 110 },
];

function openRow(r: Row) {
  if (r.invoiceId) void router.push(`/invoices/${r.invoiceId}`);
}

function exportCsv() {
  if (!report.value) return;
  void saveCsv(`Sales tax ${period.value.from} to ${period.value.to}`, [
    ['Date', 'Description', 'Customer', 'Customer state', 'Category', 'Tax code', 'Rate', 'Sale', 'Sales tax'],
    ...report.value.detail.map((r) => [
      r.date,
      r.memo ?? '',
      r.contactName ?? '',
      r.contactState ?? '',
      r.categoryName ?? '',
      r.taxCode ?? '',
      r.taxRateName ?? '',
      csvMoney(r.gross - r.tax),
      csvMoney(r.tax),
    ]),
  ]);
}
</script>

<template>
  <Page
    title="Sales tax"
    :breadcrumbs="[{ label: 'Reports', onAction: () => router.push('/reports') }]"
    size="fullWidth"
    :primary-action="{ label: 'Export CSV', icon: 'mdi:file-delimited-outline', onAction: exportCsv }"
    :secondary-actions="[
      { label: 'Print / Save PDF', icon: 'mdi:printer-outline', onAction: () => printElement(sheet) },
      { label: 'Sales by state', icon: 'mdi:map-outline', onAction: () => router.push('/reports/sales-by-state') },
    ]"
  >
    <div class="Controls">
      <Select v-model="periodKey" label="Period" :options="periodOptions" show-description />
      <div>
        <div class="Label">Basis</div>
        <SegmentedControl v-model="basis" :disabled="lodged" :options="[{ label: 'Cash', value: 'cash' }, { label: 'Accrual', value: 'accrual' }]" />
      </div>
      <Badge v-if="lodged" status="success">Filed {{ saved?.lodgedAt ? formatDay(saved.lodgedAt.slice(0, 10)) : '' }}</Badge>
      <Badge v-else-if="saved">Draft saved</Badge>
      <Badge v-else-if="period?.current" status="info">Period still running</Badge>
    </div>

    <Banner v-if="report?.untagged" status="warning" class="Untagged">
      {{ report.untagged }} {{ report.untagged === 1 ? 'sale has' : 'sales have' }} no tax code, from before sales tax was turned
      on. They're counted as non-taxable.
    </Banner>

    <Card>
      <CardSection>
        <div ref="sheet" :class="{ Loading: loading }">
          <div class="ReportHead">
            <h2>{{ books.name }}: Sales tax collected</h2>
            <p>{{ formatDay(period.from) }} – {{ formatDay(period.to) }} · {{ basis === 'cash' ? 'Cash' : 'Accrual' }} basis</p>
          </div>
          <dl class="Figures">
            <div v-for="f in figures" :key="f.label" :class="{ Strong: f.strong }">
              <dt>
                <div>{{ f.label }}</div>
                <div class="subdued Small">{{ f.help }}</div>
              </dt>
              <dd class="money">{{ money(f.value) }}</dd>
            </div>
          </dl>
          <table v-if="report && report.byRate.length > 1" class="Report ByRate">
            <thead>
              <tr><th>Rate</th><th>State</th><th class="num">Taxable sales</th><th class="num">Sales tax</th></tr>
            </thead>
            <tbody>
              <tr v-for="r in report.byRate" :key="r.id ?? 'own'">
                <td>{{ r.name }} <span class="subdued">({{ ratePercent(r.ratePpm) }}%)</span></td>
                <td>{{ r.state ? US_STATE_MAP[r.state]?.name ?? r.state : '' }}</td>
                <td class="num">{{ money(r.taxableSales) }}</td>
                <td class="num">{{ money(r.taxCollected) }}</td>
              </tr>
            </tbody>
          </table>
          <p class="subdued Note">
            Copy these into your state's sales tax return. Each rate is totalled on its own above, for returns that ask
            for sales by city or county. If a rate changed during the period, check the sales below with the state's rules.
          </p>
        </div>
      </CardSection>
      <CardSection v-if="report">
        <div class="Actions">
          <template v-if="lodged">
            <Button v-if="taxCollected > 0" type="primary" icon="mdi:bank-transfer" @click="openPay">Record payment to your state</Button>
            <Button @click="reopen">Reopen to amend</Button>
          </template>
          <template v-else>
            <Button :loading="saving" @click="saveReturn(false)">Save draft</Button>
            <Button type="primary" :disabled="saving || period?.current" @click="saveReturn(true)">Mark as filed…</Button>
            <span v-if="period?.current" class="subdued Small">You can mark it filed once the period has ended.</span>
          </template>
        </div>
      </CardSection>
    </Card>

    <Card title="Sales in this period" class="Detail">
      <DataTable :columns="columns" :rows="report?.detail ?? []" :loading="loading" empty-text="No sales in this period." @click-row="openRow">
        <template #col:date="{ row }">{{ formatDay(row.date) }}</template>
        <template #col:memo="{ row }">
          <div>{{ row.memo || row.contactName || '—' }}</div>
          <div class="subdued Small">{{ [row.contactName, row.categoryName].filter(Boolean).join(' · ') }}</div>
        </template>
        <template #col:net="{ row }"><span class="money">{{ money(row.gross - row.tax) }}</span></template>
        <template #col:tax="{ row }"><span class="money">{{ row.tax ? money(row.tax) : '' }}</span></template>
      </DataTable>
    </Card>

    <Card v-if="returns.length" title="History" class="Detail">
      <CardSection>
        <table class="Report">
          <thead>
            <tr><th>Period</th><th>Status</th><th class="num">Taxable sales</th><th class="num">Sales tax</th></tr>
          </thead>
          <tbody>
            <tr v-for="r in returns" :key="r.id" class="Clickable" @click="periodKey = r.periodStart">
              <td>{{ formatDay(r.periodStart) }} – {{ formatDay(r.periodEnd) }}</td>
              <td><Badge :status="r.status === 'lodged' ? 'success' : undefined">{{ r.status === 'lodged' ? 'Filed' : 'Draft' }}</Badge></td>
              <td class="num">{{ money(r.figures.taxableSales ?? 0) }}</td>
              <td class="num">{{ money(r.figures.taxCollected ?? 0) }}</td>
            </tr>
          </tbody>
        </table>
      </CardSection>
    </Card>

    <Modal
      :visible="paying"
      title="Pay sales tax"
      :primary-action="{ label: 'Record payment', onAction: savePay }"
      :secondary-actions="[{ label: 'Cancel', onAction: () => (paying = false) }]"
      @close="paying = false"
    >
      <ModalSection>
        <FormLayout>
          <TextField inputmode="decimal" v-model="pay.amount" label="Amount" :prefix="books.currency" align="right" :error="payError" />
          <DatePicker v-model="pay.date" type="date" model-format="YYYY-MM-DD" label="Date paid" />
          <Select v-model="pay.accountId" label="Paid from" :options="payAccounts" />
        </FormLayout>
      </ModalSection>
    </Modal>
  </Page>
</template>

<style scoped>
.Controls {
  display: flex;
  align-items: flex-end;
  flex-wrap: wrap;
  gap: 16px;
  margin-bottom: 16px;
}

.Controls > :first-child {
  min-width: 240px;
}

.Label {
  font-size: 13px;
  margin-bottom: 6px;
}

.Untagged {
  margin-bottom: 16px;
}

.Loading {
  opacity: 0.6;
  transition: opacity 0.15s;
}

.Figures {
  margin: 0;
  max-width: 560px;
}

.Figures > div {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 16px;
  padding: 10px 0;
  border-bottom: 1px solid var(--octans-border);
}

.Figures dd {
  margin: 0;
  font-size: 15px;
}

.Strong dt > :first-child,
.Strong dd {
  font-weight: 600;
}

.Small {
  font-size: 12px;
}

.Note {
  margin: 16px 0 0;
  font-size: 12px;
}

.Detail {
  margin-top: 16px;
}

.ByRate {
  margin-top: 16px;
  max-width: 720px;
}

.Actions {
  display: flex;
  align-items: center;
  gap: 8px;
}

.Clickable {
  cursor: pointer;
}
</style>
