<script setup lang="ts">
// Canada: T4A Box 048 summary (fees for services >= $500 in a calendar year),
// due by the last day of February of the following year.
import { computed, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Badge, Banner, Button, Card, CardSection, DataTable, Page, Select, toast, type DataTableColumnType } from '@octans/ui';
import { api, errorMessage, type T4aReport } from '../lib/api';
import { csvMoney, saveCsv } from '../lib/csv';
import { formatDay, today } from '../lib/dates';
import { onBooksChanged } from '../lib/live';
import { formatMoney } from '../lib/money';
import { session } from '../lib/session';
import { t4aDue } from '../shared/caTaxYears';

const router = useRouter();
const books = computed(() => session.books!);
const money = (v: number) => formatMoney(v, books.value.currency);

const thisYear = Number(today().slice(0, 4));
const year = ref(thisYear - 1);
const yearOptions = [0, 1, 2, 3].map((i) => ({ label: String(thisYear - i), value: thisYear - i }));
const report = ref<T4aReport | null>(null);
const loading = ref(false);

async function load() {
  loading.value = true;
  try {
    report.value = await api.t4aReport({ year: year.value });
  } finally {
    loading.value = false;
  }
}
watch(year, load);
onMounted(load);
onBooksChanged(load);

const columns: DataTableColumnType[] = [
  { key: 'name', label: 'Contractor', minWidth: 200 },
  { key: 'tin', label: 'SIN / BN', width: 150 },
  { key: 'payments', label: 'Payments', type: 'integer', width: 95 },
  { key: 'net', label: 'Fees (Box 048)', width: 135 },
  { key: 'tax', label: 'GST/HST', width: 115 },
  { key: 'gross', label: 'Total paid', width: 130 },
  { key: 'status', label: 'Status', width: 160 },
];

async function flagVendor(id: number, name: string) {
  try {
    const list = await api.listContacts();
    const c = list.find((x) => x.id === id);
    if (!c) return;
    await api.saveContact({ ...c, is1099: true });
    toast({ title: `Added ${name} to T4A`, tone: 'success' });
    await load();
  } catch (e) {
    toast({ title: "Couldn't update contact", content: errorMessage(e), tone: 'error' });
  }
}

function exportCsv() {
  const r = report.value;
  if (!r) return;
  void saveCsv(`T4A Box 048 ${r.year}`, [
    ['Contractor', 'Legal name', 'SIN / Business Number', 'Address', 'Email', 'Payments', 'Fees before tax (Box 048)', 'GST/HST', 'Total paid', 'Over $500'],
    ...r.payees.map((p) => [
      p.name,
      p.legalName ?? '',
      p.tin ?? '',
      (p.address ?? '').replace(/\n/g, ', '),
      p.email ?? '',
      String(p.payments),
      csvMoney(p.net),
      csvMoney(p.tax),
      csvMoney(p.gross),
      p.overThreshold ? 'Yes' : 'No',
    ]),
  ]);
}
</script>

<template>
  <Page
    title="T4A contractors (Box 048)"
    :breadcrumbs="[{ label: 'Reports', onAction: () => router.push('/reports') }]"
    size="fullWidth"
    :primary-action="{ label: 'Export CSV', icon: 'mdi:file-delimited-outline', onAction: exportCsv }"
  >
    <div class="Controls">
      <Select v-model="year" label="Calendar year" :options="yearOptions" />
      <div class="subdued Small">Due {{ formatDay(t4aDue(year)) }} · Threshold {{ money(report?.threshold ?? 50_000) }}</div>
    </div>

    <Banner v-if="report?.suggested.length" status="info" title="Contractors you paid $500 or more who aren't flagged for T4A" class="Gap">
      <div class="Suggestions">
        <div v-for="s in report.suggested" :key="s.id" class="Suggestion">
          <span>{{ s.name }} · {{ money(s.gross) }} ({{ s.payments }} {{ s.payments === 1 ? 'payment' : 'payments' }})</span>
          <Button size="small" @click="flagVendor(s.id, s.name)">Include on T4A</Button>
        </div>
      </div>
    </Banner>

    <Card>
      <CardSection v-if="report">
        <div class="Totals">
          <div>
            <div class="subdued Small">Box 048 fees (before tax)</div>
            <div class="Big money">{{ money(report.totals.net) }}</div>
          </div>
          <div>
            <div class="subdued Small">GST/HST paid</div>
            <div class="Big money">{{ money(report.totals.tax) }}</div>
          </div>
          <div>
            <div class="subdued Small">Total paid</div>
            <div class="Big money">{{ money(report.totals.gross) }}</div>
          </div>
        </div>
      </CardSection>
      <DataTable
        :columns="columns"
        :rows="report?.payees ?? []"
        :loading="loading"
        empty-text="No vendors flagged for T4A slips in this year. Mark contractors under Contacts."
      >
        <template #col:name="{ row }">
          <div>{{ row.name }}</div>
          <div v-if="row.legalName && row.legalName !== row.name" class="subdued Small">{{ row.legalName }}</div>
        </template>
        <template #col:tin="{ row }">{{ row.tin || 'Missing' }}</template>
        <template #col:net="{ row }"><span class="money">{{ money(row.net) }}</span></template>
        <template #col:tax="{ row }"><span class="money">{{ money(row.tax) }}</span></template>
        <template #col:gross="{ row }"><span class="money">{{ money(row.gross) }}</span></template>
        <template #col:status="{ row }">
          <Badge v-if="!row.overThreshold" status="info">Under $500</Badge>
          <Badge v-else-if="row.missing.length" status="warning">Missing {{ row.missing.join(', ') }}</Badge>
          <Badge v-else status="success">Ready</Badge>
        </template>
      </DataTable>
    </Card>

    <p class="subdued Note">
      Box 048 on Form T4A reports fees for services paid to non-employee contractors ($500 or more in the calendar year). File T4A slips with the CRA and send copies to recipients by the last day of February.
    </p>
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
  min-width: 140px;
}

.Gap {
  margin-bottom: 16px;
}

.Suggestions {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 6px;
}

.Suggestion {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}

.Totals {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
  gap: 16px;
}

.Big {
  font-size: 22px;
  font-weight: 600;
  margin: 4px 0;
}

.Small {
  font-size: 12px;
}

.Note {
  margin: 12px 0 0;
  font-size: 12px;
}
</style>
