<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue';
import {
  DataTable,
  FormLayout,
  Modal,
  ModalSection,
  Page,
  SegmentedControl,
  Select,
  TextField,
  ToggleSwitch,
  toast,
  type DataTableColumnType,
} from '@octans/ui';
import { api, errorMessage, type Category, type CategoryClass, type CategoryKind, type TaxCode } from '../lib/api';
import { CLASS_INFO, classOptions } from '../lib/categoryClass';
import { useFillHeight } from '../lib/fillHeight';
import { onBooksChanged } from '../lib/live';
import { booksProfile, booksTax, session } from '../lib/session';
import { INDIRECT_TAX_KEY, PROVINCIAL_TAX_KEY, taxCodeLabel, taxCodeOr, taxCodesFor, tracksTax } from '../shared/tax';
import { caProvTax } from '../shared/canada';
import { SCHEDULE_C_LINES, SCHEDULE_C_MAP } from '../shared/scheduleC';
import { incomeReturnFor } from '../shared/incomeReturnLines';

const country = computed(() => session.books?.country);
/** Tax codes matter on this side (not US purchases). */
const taxOnFor = (k: CategoryKind) => !!booksTax() && tracksTax(booksProfile().tax, k);
const usesScheduleC = computed(() => country.value === 'US');

const categories = ref<Category[]>([]);
const loading = ref(true);
const kind = ref<CategoryKind>('expense');
const showArchived = ref(false);

const rows = computed(() =>
  categories.value.filter((c) => c.kind === kind.value && (showArchived.value || !c.archived)),
);
const hasArchived = computed(() => categories.value.some((c) => c.kind === kind.value && c.archived));

const kindOptions = [
  { label: 'Expenses', value: 'expense' },
  { label: 'Income', value: 'income' },
];

const columns = computed<DataTableColumnType[]>(() => [
  { key: 'name', label: 'Name' },
  { key: 'class', label: 'Type', width: 200, format: (v: CategoryClass) => (v === 'pnl' ? '' : CLASS_INFO[v].label) },
  ...(taxOnFor(kind.value)
    ? [{
        key: 'taxCode',
        label: 'Usual tax code',
        width: 240,
        format: (v: TaxCode | null, row: Category) => {
          const base = v ? taxCodeLabel(booksProfile().tax, v) : 'None';
          return row.kind === 'expense' && row.class === 'pnl' && row.itcPct < 100 ? `${base} (${row.itcPct}% claimable)` : base;
        },
      }]
    : []),
  ...(usesReturn.value
    ? [{
        key: 'reportLine',
        label: returnName.value,
        width: 240,
        format: (v: string | null, row: Category) =>
          v === 'estimated-tax' && instalmentWord.value
            ? instalmentWord.value
            : v === INDIRECT_TAX_KEY
            ? `${booksProfile().tax?.name ?? 'Tax'} settlement`
            : v === PROVINCIAL_TAX_KEY
            ? `${provTax.value?.name ?? 'Provincial tax'} settlement`
            : row.class !== 'pnl'
            ? ''
            : `${lineText(v)}${row.lineGuessed ? ' (guessed: check)' : ''}`,
      }]
    : []),
  { key: 'uses', label: 'Transactions', type: 'integer' as const, width: 140 },
]);

/** AU (P8), NZ (IR10), UK (SA103), or Canada (T2125); null for the US (Schedule C). */
const otherReturn = computed(() => incomeReturnFor(session.books?.country ?? ''));
const returnName = computed(() => {
  if (usesScheduleC.value) return 'Schedule C';
  const c = otherReturn.value?.country;
  if (c === 'AU') return 'Business schedule';
  if (c === 'GB') return 'SA103';
  if (c === 'CA') return 'T2125';
  return 'IR10';
});
const returnFieldLabel = computed(() => {
  if (usesScheduleC.value) return 'Schedule C line';
  const c = otherReturn.value?.country;
  if (c === 'AU') return 'Business schedule label (P8)';
  if (c === 'GB') return 'SA103 box';
  if (c === 'CA') return 'T2125 line';
  return 'IR10 box';
});
const usesReturn = computed(() => usesScheduleC.value || !!otherReturn.value);
const otherMap = computed(() => new Map((otherReturn.value?.lines ?? []).map((l) => [l.key, l])));
function lineText(v: string | null) {
  if (usesScheduleC.value && v === 'form-4797') return FORM_4797.label;
  if (usesScheduleC.value) return v && SCHEDULE_C_MAP[v] ? `${SCHEDULE_C_MAP[v].line} ${SCHEDULE_C_MAP[v].label}` : 'Not mapped';
  const l = v ? otherMap.value.get(v) : null;
  return l ? `${l.code} ${l.label}` : 'Not mapped';
}
const lineHelp = (v: string | null) => (v === 'form-4797' ? FORM_4797.description : v ? (usesScheduleC.value ? SCHEDULE_C_MAP[v]?.help : otherMap.value.get(v)?.help) : undefined);
const instalmentWord = computed(() => ({ US: 'Estimated tax payments (Form 1040-ES)', AU: 'PAYG instalments', NZ: 'Provisional tax payments' } as Record<string, string | undefined>)[session.books?.country ?? '']);
const isIndirectSettlement = computed(() => form.value.reportLine === INDIRECT_TAX_KEY);
function setIndirectTax(on: boolean) {
  form.value.reportLine = on ? INDIRECT_TAX_KEY : form.value.reportLine === INDIRECT_TAX_KEY ? null : form.value.reportLine;
}
/** Canada with provincial tax on: PST, RST or QST payments clear their own account. */
const provTax = computed(() => (session.books?.country === 'CA' && session.books.provTaxEnabled ? caProvTax(session.books.homeState) : null));
function setProvincialTax(on: boolean) {
  form.value.reportLine = on ? PROVINCIAL_TAX_KEY : form.value.reportLine === PROVINCIAL_TAX_KEY ? null : form.value.reportLine;
}
function setEstimatedTax(on: boolean) {
  form.value.reportLine = on ? 'estimated-tax' : form.value.reportLine === 'estimated-tax' ? null : form.value.reportLine;
}

/** US: gains on business property sold go on Form 4797, not Schedule C. */
const FORM_4797 = { label: 'Form 4797 (not Schedule C)', value: 'form-4797', description: 'Gains on equipment and other business property sold.' };
const lineOptions = computed(() => [
  { label: 'Not mapped', value: null },
  ...(usesScheduleC.value
    ? [
        ...SCHEDULE_C_LINES.filter((l) => l.kind === form.value.kind).map((l) => ({ label: `${l.line} ${l.label}`, value: l.key, description: l.help })),
        ...(form.value.kind === 'income' ? [FORM_4797] : []),
      ]
    : (otherReturn.value?.lines ?? []).filter((l) => l.kind === form.value.kind).map((l) => ({ label: `${l.code} ${l.label}`, value: l.key, description: l.help }))),
]);

const taxOptions = computed(() =>
  taxCodesFor(booksProfile().tax, form.value.kind).map((t) => ({
    label: t.label,
    value: t.code,
    description: t.help,
  })),
);

async function load() {
  loading.value = true;
  try {
    categories.value = await api.listCategories();
  } finally {
    loading.value = false;
  }
}

const editing = ref(false);
const saving = ref(false);
const form = ref({
  id: undefined as number | undefined,
  name: '',
  kind: 'expense' as CategoryKind,
  class: 'pnl' as CategoryClass,
  taxCode: null as TaxCode | null,
  reportLine: null as string | null,
  parentId: null as number | null,
  itcPct: '100',
});

/** Top-level categories of the same side and type; one with sub-categories of its own stays top level. */
const hasChildren = computed(() => !!form.value.id && categories.value.some((c) => c.parentId === form.value.id));
const parentOptions = computed(() =>
  categories.value
    .filter((c) => c.kind === form.value.kind && c.class === form.value.class && !c.parentId && c.id !== form.value.id)
    .filter((c) => !c.archived || c.id === form.value.parentId)
    .map((c) => ({ label: c.name, value: c.id })),
);
// Changing side or type can leave the chosen parent no longer fitting.
watch(parentOptions, (opts) => {
  if (form.value.parentId !== null && !opts.some((o) => o.value === form.value.parentId)) form.value.parentId = null;
});
const offBas = computed(() => CLASS_INFO[form.value.class].offBas);
const nameError = ref<string | null>(null);

function openEditor(c?: Category) {
  nameError.value = null;
  form.value = c
    ? { id: c.id, name: c.name, kind: c.kind, class: c.class, taxCode: c.taxCode, reportLine: c.reportLine, parentId: c.parentId, itcPct: String(c.itcPct ?? 100) }
    : { id: undefined, name: '', kind: kind.value, class: 'pnl', taxCode: taxCodeOr(booksProfile().tax, kind.value, null), reportLine: null, parentId: null, itcPct: '100' };
  editing.value = true;
}

async function save() {
  if (!form.value.name.trim()) {
    nameError.value = 'Give the category a name.';
    return;
  }
  const itcPct = Number(form.value.itcPct);
  if (form.value.kind === 'expense' && form.value.class === 'pnl' && (!Number.isFinite(itcPct) || itcPct < 0 || itcPct > 100)) {
    nameError.value = 'Tax claimable percentage must be between 0 and 100.';
    return;
  }
  saving.value = true;
  try {
    await api.saveCategory({ ...form.value, itcPct: Math.round(itcPct) });
    editing.value = false;
    kind.value = form.value.kind;
    await load();
  } catch (e) {
    nameError.value = errorMessage(e);
  } finally {
    saving.value = false;
  }
}

async function setArchived(c: Category, archived: boolean) {
  try {
    await api.archiveCategory(c.id, archived);
    toast({ title: archived ? `Archived ${c.name}` : `Restored ${c.name}` });
    await load();
  } catch (e) {
    toast({ title: "Couldn't update category", content: errorMessage(e), tone: 'error' });
  }
}

onMounted(load);
onBooksChanged(load);

// The table scrolls inside itself, filling the window below the filters.
const tableBox = ref<HTMLElement | null>(null);
const maxHeight = useFillHeight(tableBox);
</script>

<template>
  <Page size="fullWidth"
    title="Categories"
    subtitle="How income and spending are grouped on your reports."
    :primary-action="{ label: 'Add category', icon: 'mdi:plus', onAction: () => openEditor() }"
  >
    <div class="Toolbar">
      <SegmentedControl v-model="kind" :options="kindOptions" />
      <ToggleSwitch v-if="hasArchived" v-model="showArchived" label="Show archived" />
    </div>
    <div ref="tableBox">
      <DataTable
        :max-height="maxHeight"
        :columns="columns"
        :rows="rows"
        :loading="loading"
        empty-text="No categories here yet."
        @dblclick-row="(row: Category) => openEditor(row)"
        :row-actions="(row: Category) => [
          { label: 'Edit', icon: 'mdi:pencil-outline', onAction: () => openEditor(row) },
          row.archived
            ? { label: 'Restore', icon: 'mdi:archive-arrow-up-outline', onAction: () => setArchived(row, false) }
            : { label: 'Archive', icon: 'mdi:archive-outline', onAction: () => setArchived(row, true) },
        ]"
      >
        <template #col:name="{ row }">
          <span :class="{ Child: row.parentId }">{{ row.name }}{{ row.archived ? ' (archived)' : '' }}</span>
        </template>
      </DataTable>
    </div>

    <Modal
      :visible="editing"
      :title="form.id ? 'Edit category' : 'Add category'"
      :loading="saving"
      :primary-action="{ label: form.id ? 'Save' : 'Add category', onAction: save }"
      :secondary-actions="[{ label: 'Cancel', onAction: () => (editing = false) }]"
      @close="editing = false"
    >
      <ModalSection>
        <FormLayout>
          <SegmentedControl v-if="!form.id" v-model="form.kind" :options="kindOptions" />
          <TextField
            v-model="form.name"
            label="Name"
            placeholder="e.g. Software & Subscriptions"
            required
            :error="nameError"
            @keydown.enter="save"
          />
          <Select
            v-model="form.class"
            label="Type"
            :options="classOptions(form.kind)"
            show-description
            :help-text="form.class === 'pnl' ? '' : 'Kept off Profit & Loss. Shown below it as other money in and out.'"
          />
          <Select
            v-if="!hasChildren"
            v-model="form.parentId"
            label="Inside (optional)"
            :options="parentOptions"
            clearable
            placeholder="Nothing (top level)"
            help-text="Make it a sub-category. Reports show it under the parent, and the parent's total includes it."
          />
          <p v-else class="subdued Hint">Has sub-categories, so it stays at the top level.</p>
          <Select
            v-if="usesReturn && form.class === 'pnl'"
            v-model="form.reportLine"
            :label="returnFieldLabel"
            :options="lineOptions"
            show-description
            :help-text="lineHelp(form.reportLine) ?? `Where this category's total goes on your ${returnName}.`"
          />
          <template v-if="form.class === 'tax' && booksProfile().tax">
            <ToggleSwitch
              :model-value="isIndirectSettlement"
              :label="`${booksProfile().tax!.name} ${form.kind === 'income' ? 'refunds' : 'payments'} go here`"
              @update:model-value="setIndirectTax"
            />
            <p class="subdued Hint">Clears the {{ booksProfile().tax!.account }} balance on your Balance Sheet.</p>
          </template>
          <template v-if="form.class === 'tax' && (provTax || form.reportLine === PROVINCIAL_TAX_KEY)">
            <ToggleSwitch
              :model-value="form.reportLine === PROVINCIAL_TAX_KEY"
              :label="`${provTax?.name ?? 'Provincial tax'} ${form.kind === 'income' ? 'refunds' : 'payments'} go here`"
              @update:model-value="setProvincialTax"
            />
            <p class="subdued Hint">Clears the {{ provTax?.name ?? 'provincial tax' }} balance on your Balance Sheet.</p>
          </template>
          <template v-if="instalmentWord && form.class === 'tax' && form.kind === 'expense'">
            <ToggleSwitch
              :model-value="form.reportLine === 'estimated-tax'"
              :label="`${instalmentWord} go here`"
              @update:model-value="setEstimatedTax"
            />
            <p class="subdued Hint">The {{ usesScheduleC ? 'Estimated tax' : instalmentWord }} report counts payments in this category.</p>
          </template>
          <Select
            v-if="taxOnFor(form.kind) && !offBas"
            v-model="form.taxCode"
            label="Usual tax code"
            :options="taxOptions"
            show-description
            clearable
            help-text="New transactions in this category start with this code. You can change it on each one."
          />
          <TextField
            v-if="form.kind === 'expense' && form.class === 'pnl' && taxOnFor('expense')"
            v-model="form.itcPct"
            :label="`Claimable ${booksProfile().tax?.short ?? 'tax'}`"
            suffix="%"
            inputmode="numeric"
            placeholder="100"
            help-text="Usually 100%. Use 50% for Canadian meals and entertainment, or 0% for non-claimable expenses. Unclaimed tax stays in the expense cost."
          />
        </FormLayout>
      </ModalSection>
    </Modal>
  </Page>
</template>

<style scoped>
.Toolbar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}
.Child {
  padding-left: 20px;
  position: relative;
}

.Child::before {
  content: '↳';
  position: absolute;
  left: 4px;
  color: var(--octans-text-subdued);
}

.Hint {
  margin: 0;
  font-size: 13px;
}
</style>
