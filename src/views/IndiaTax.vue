<script setup lang="ts">
// India: TDS Receivable (for Form 26AS / AIS reconciliation) and Section 44ADA
// presumptive taxation summary (50% profit for specified professionals).
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Badge, Banner, Card, CardSection, DataTable, Page, Select, type DataTableColumnType } from '@octans/ui';
import { api, type In44adaReport, type InTdsReport } from '../lib/api';
import { csvMoney, saveCsv } from '../lib/csv';
import { formatDay, today } from '../lib/dates';
import { onBooksChanged } from '../lib/live';
import { formatMoney } from '../lib/money';
import { session } from '../lib/session';
import { incomeYearLabel, incomeYearOf, incomeYearRange } from '../shared/incomeYear';

const router = useRouter();
const books = computed(() => session.books!);
const money = (v: number) => formatMoney(v, books.value.currency);
const ys = computed(() => books.value.fiscalYearStart);

const thisYear = incomeYearOf(today(), ys.value);
const year = ref(thisYear);
const yearOptions = computed(() => [0, 1, 2, 3].map((i) => ({ label: incomeYearLabel(thisYear - i, ys.value), value: thisYear - i })));
const range = computed(() => incomeYearRange(year.value, ys.value));

const tds = ref<InTdsReport | null>(null);
const p44 = ref<In44adaReport | null>(null);
const loading = ref(false);

async function load() {
  loading.value = true;
  try {
    [tds.value, p44.value] = await Promise.all([
      api.inTdsReport(range.value),
      api.in44adaReport({ year: year.value }),
    ]);
  } finally {
    loading.value = false;
  }
}
watch(year, load);
onMounted(load);
onBooksChanged(load);

const clientColumns: DataTableColumnType[] = [
  { key: 'contactName', label: 'Client', minWidth: 200 },
  { key: 'gstin', label: 'GSTIN', width: 170 },
  { key: 'count', label: 'Deductions', type: 'integer', width: 110 },
  { key: 'invoiceTotal', label: 'Invoice total', width: 140 },
  { key: 'tdsTotal', label: 'TDS deducted', width: 140 },
];

const entryColumns: DataTableColumnType[] = [
  { key: 'date', label: 'Date', width: 115 },
  { key: 'contactName', label: 'Client', minWidth: 180 },
  { key: 'invoiceNumber', label: 'Invoice', width: 130 },
  { key: 'memo', label: 'Details', minWidth: 180 },
  { key: 'amount', label: 'TDS', width: 130 },
];

function exportTdsCsv() {
  if (!tds.value) return;
  void saveCsv(`TDS Receivable ${incomeYearLabel(year.value, ys.value)}`, [
    ['Date', 'Client', 'GSTIN', 'Invoice', 'Details', 'TDS deducted'],
    ...tds.value.entries.map((e) => [
      e.date,
      e.contactName,
      e.gstin ?? '',
      e.invoiceNumber ?? '',
      e.memo ?? '',
      csvMoney(e.amount),
    ]),
    ['', 'Total', '', '', '', csvMoney(tds.value.total)],
  ]);
}
</script>

<template>
  <Page
    title="TDS & Section 44ADA"
    :breadcrumbs="[{ label: 'Reports', onAction: () => router.push('/reports') }]"
    size="fullWidth"
    :primary-action="{ label: 'Export TDS CSV', icon: 'mdi:file-delimited-outline', onAction: exportTdsCsv }"
  >
    <div class="Controls">
      <Select v-model="year" label="Financial year" :options="yearOptions" />
    </div>

    <Card v-if="p44" title="Section 44ADA presumptive taxation" class="Gap">
      <CardSection>
        <div class="Tiles">
          <div>
            <div class="subdued Small">Gross receipts (accrual)</div>
            <div class="Big money">{{ money(p44.grossReceipts) }}</div>
            <div class="subdued Small">Cash received: {{ money(p44.cashReceipts) }}</div>
          </div>
          <div>
            <div class="subdued Small">Presumptive taxable profit (50%)</div>
            <div class="Big money">{{ money(p44.presumptiveProfit) }}</div>
            <div class="subdued Small">Actual P&amp;L net profit: {{ money(p44.actualProfit) }}</div>
          </div>
          <div>
            <div class="subdued Small">Eligibility</div>
            <div class="Big">
              <Badge v-if="p44.eligibleStandard" status="success">Within ₹50 lakh limit</Badge>
              <Badge v-else-if="p44.eligibleDigital" status="info">Within ₹75 lakh digital limit</Badge>
              <Badge v-else status="warning">Over ₹75 lakh limit</Badge>
            </div>
            <div class="subdued Small">₹75 lakh applies when cash receipts are 5% or less of total receipts.</div>
          </div>
        </div>
        <Banner v-if="p44.eligibleDigital && p44.actualProfit < p44.presumptiveProfit" status="info" title="Actual profit is below 50%" class="GapTop">
          Declaring less than 50% of gross receipts under Section 44ADA requires maintaining books of account and a tax audit under Section 44AB if total income exceeds the basic exemption limit.
        </Banner>
        <div class="Dates">
          <div class="subdued Small" style="margin-bottom: 6px;">Advance tax due dates ({{ incomeYearLabel(year, ys) }})</div>
          <div class="DateRow" v-for="d in p44.advanceTaxDates" :key="d.due">
            <span>{{ d.label }}</span>
            <span class="money">{{ formatDay(d.due) }}</span>
          </div>
          <p class="subdued Small" style="margin: 8px 0 0;">
            Professionals opting into Section 44ADA can pay 100% of advance tax in one instalment by 15 March instead of four quarterly instalments.
          </p>
        </div>
      </CardSection>
    </Card>

    <Card title="TDS receivable (by client)" class="Gap">
      <CardSection>
        <div class="TdsHead">
          <div>
            <div class="subdued Small">Total TDS deducted by clients ({{ formatDay(range.from) }} – {{ formatDay(range.to) }})</div>
            <div class="Big money">{{ money(tds?.total ?? 0) }}</div>
          </div>
          <p class="subdued Small" style="max-width: 440px; margin: 0;">
            Reconcile these client deductions against Form 26AS and your Annual Information Statement (AIS) on the Income Tax portal before filing ITR-3 or ITR-4.
          </p>
        </div>
      </CardSection>
      <DataTable
        :columns="clientColumns"
        :rows="tds?.byClient ?? []"
        :loading="loading"
        empty-text="No TDS deductions recorded in this financial year."
      >
        <template #col:gstin="{ row }">{{ row.gstin || '—' }}</template>
        <template #col:invoiceTotal="{ row }"><span class="money">{{ money(row.invoiceTotal) }}</span></template>
        <template #col:tdsTotal="{ row }"><span class="money">{{ money(row.tdsTotal) }}</span></template>
      </DataTable>
    </Card>

    <Card v-if="tds?.entries.length" title="TDS deductions">
      <DataTable :columns="entryColumns" :rows="tds.entries" :loading="loading">
        <template #col:date="{ row }">{{ formatDay(row.date) }}</template>
        <template #col:invoiceNumber="{ row }">{{ row.invoiceNumber || '—' }}</template>
        <template #col:amount="{ row }"><span class="money">{{ money(row.amount) }}</span></template>
      </DataTable>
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
  min-width: 180px;
}

.Gap {
  margin-bottom: 16px;
}

.GapTop {
  margin-top: 12px;
}

.Tiles {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 16px;
}

.TdsHead {
  display: flex;
  justify-content: space-between;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}

.Big {
  font-size: 22px;
  font-weight: 600;
  margin: 4px 0;
}

.Small {
  font-size: 12px;
}

.Dates {
  margin-top: 16px;
  padding-top: 12px;
  border-top: 1px solid var(--octans-border);
}

.DateRow {
  display: flex;
  justify-content: space-between;
  padding: 4px 0;
  font-size: 13px;
}
</style>
