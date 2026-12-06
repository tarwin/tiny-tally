<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import {
  Button,
  DatePicker,
  FormLayout,
  FormLayoutGroup,
  Modal,
  ModalSection,
  SegmentedControl,
  Select,
  TextField,
  ToggleSwitch,
  confirmModal,
  toast,
} from '@octans/ui';
import Attachments from './Attachments.vue';
import { api, errorMessage, type Account, type AttachmentFile, type Category, type Contact, type EntryKind, type Frequency, type SplitInput, type TaxCode, type TaxRate } from '../lib/api';
import { CLASS_INFO } from '../lib/categoryClass';
import { FREQUENCY_OPTIONS, nextOccurrence } from '../lib/schedule';
import { today } from '../lib/dates';
import { entryEditor } from '../lib/entryEditor';
import { formatMoney, parseMoney, ratePercent, toInput } from '../lib/money';
import { booksProfile, booksTax, session } from '../lib/session';
import { TAX_CODE_MAP, claimableTax, lineRateOptions, taxCodeOr, taxCodesFor, taxFromInclusive, tracksTax } from '../shared/tax';
import { defaultLineRate } from '../shared/countries';

const accounts = ref<Account[]>([]);
const categories = ref<Category[]>([]);
const contacts = ref<Contact[]>([]);
const saving = ref(false);
const amountField = ref<InstanceType<typeof TextField> | null>(null);

const form = ref({
  kind: 'expense' as EntryKind,
  amount: '',
  date: today(),
  accountId: null as number | null,
  toAccountId: null as number | null,
  categoryId: null as number | null,
  /** Money back: the category is on the other side (see `side`). */
  refund: false,
  contactId: null as number | null,
  memo: '',
  taxCode: null as TaxCode | null,
  /** null = work it out from the amount */
  taxAmount: null as string | null,
  /** US sales: null is the books' own rate. */
  taxRateId: null as number | null,
  taxRatePpm: null as number | null,
});
const errors = ref<Record<string, string | undefined>>({});
/** Receipts picked before a new transaction is saved. */
const pendingFiles = ref<AttachmentFile[]>([]);

// Remembered between entries so a run of receipts doesn't need re-picking.
const lastUsed: Partial<Record<EntryKind, { accountId: number | null; date: string }>> = {};

const newContact = ref<{ name: string } | null>(null);

const currency = computed(() => session.books?.currency ?? 'USD');
const router = useRouter();
const editing = computed(() => entryEditor.entry);
const isTransfer = computed(() => form.value.kind === 'transfer');
/**
 * Which categories it goes on, and so its tax: the money's own side, or the
 * other one for a refund (money back from a supplier comes off an expense).
 */
const side = computed<'income' | 'expense'>(() => {
  const own = form.value.kind === 'income' ? 'income' : 'expense';
  return form.value.refund && !isTransfer.value ? (own === 'income' ? 'expense' : 'income') : own;
});
const refundLabel = computed(() => (form.value.kind === 'income' ? 'Refund from a supplier' : 'Refund to a customer'));

const kindOptions = [
  { label: 'Expense', value: 'expense', icon: 'mdi:arrow-up-bold-circle-outline' },
  { label: 'Income', value: 'income', icon: 'mdi:arrow-down-bold-circle-outline' },
  { label: 'Transfer', value: 'transfer', icon: 'mdi:swap-horizontal' },
];

function usable<T extends { id: number; archived: boolean }>(rows: T[], keep: (number | null)[]) {
  return rows.filter((r) => !r.archived || keep.includes(r.id));
}

const accountOptions = computed(() => {
  const keep = [editing.value?.accountId ?? null, editing.value?.toAccountId ?? null];
  return usable(accounts.value, keep)
    .filter((a) => !a.holds || keep.includes(a.id))
    .map((a) => ({
      label: a.name,
      value: a.id,
      description: formatMoney(a.balance, currency.value),
    }));
});

const toAccountOptions = computed(() => accountOptions.value.filter((o) => o.value !== form.value.accountId));

const categoryOptions = computed(() =>
  usable(
    categories.value.filter((c) => c.kind === side.value),
    [editing.value?.categoryId ?? null],
  ).map((c) => ({ label: c.path, value: c.id, description: c.class === 'pnl' ? undefined : CLASS_INFO[c.class].label })),
);
const category = computed(() => categories.value.find((c) => c.id === form.value.categoryId) ?? null);
/** Tax payments, owner's money and loans: no tax, not on a tax return. */
const offBas = computed(() => !!category.value && CLASS_INFO[category.value.class].offBas);

const contactGroups = computed(() => {
  const active = usable(contacts.value, [editing.value?.contactId ?? null]);
  const opt = (c: Contact) => ({ label: c.name, value: c.id });
  const vendors = { title: 'Vendors', options: active.filter((c) => c.kind === 'vendor').map(opt) };
  const customers = { title: 'Customers', options: active.filter((c) => c.kind === 'customer').map(opt) };
  const groups = side.value === 'income' ? [customers, vendors] : [vendors, customers];
  return groups.filter((g) => g.options.length);
});

const labels = computed(() => {
  if (form.value.refund && !isTransfer.value) {
    return form.value.kind === 'income'
      ? { account: 'Deposited to', contact: 'Refunded by', title: 'refund received' }
      : { account: 'Paid from', contact: 'Refunded to', title: 'refund paid' };
  }
  switch (form.value.kind) {
    case 'income':
      return { account: 'Deposited to', contact: 'Received from', title: 'income' };
    case 'transfer':
      return { account: 'From', contact: '', title: 'transfer' };
    default:
      return { account: 'Paid from', contact: 'Paid to', title: 'expense' };
  }
});

// ---- tax ----------------------------------------------------------------------
const tax = computed(() => booksTax());
const taxKind = side;
// US purchases carry no tax to claim, so there's nothing to pick.
const taxTracked = computed(() => !!tax.value && !isTransfer.value && tracksTax(booksProfile().tax, taxKind.value));
const taxOn = computed(() => taxTracked.value && !offBas.value);
const taxOptions = computed(() =>
  taxCodesFor(booksProfile().tax, taxKind.value).map((t) => ({
    label: t.label,
    value: t.code,
    description: t.help,
  })),
);
// US sales can be at one of several rates (Settings → Other sales tax rates).
const taxRates = ref<TaxRate[]>([]);
const usIncome = computed(() => session.books?.country === 'US' && side.value === 'income' && taxTracked.value);
const usSale = computed(() => usIncome.value && taxOn.value);
const rateOptions = computed(() => [
  { label: `${session.books?.taxRateName || 'Your rate'} (${ratePercent(session.books?.taxRatePpm ?? 0)}%)`, value: null },
  ...taxRates.value
    .filter((r) => !r.archived || r.id === form.value.taxRateId)
    .map((r) => ({ label: `${r.name} (${ratePercent(r.ratePpm)}%)`, value: r.id })),
]);
/** India, Canada and the UK: each transaction has its own rate. */
const lineRates = computed(() => lineRateOptions(tax.value));
const lineRated = computed(() => !!lineRates.value.length && taxOn.value);
const booksLineRate = () => (session.books ? defaultLineRate(session.books, null, today()) : null);
const ratePpm = computed(() =>
  lineRated.value ? form.value.taxRatePpm ?? booksLineRate() ?? session.books?.taxRatePpm
  : usSale.value ? taxRates.value.find((r) => r.id === form.value.taxRateId)?.ratePpm ?? session.books?.taxRatePpm : session.books?.taxRatePpm,
);
const autoTax = computed(() => {
  const amount = parseMoney(form.value.amount, currency.value) ?? 0;
  const raw = taxFromInclusive(amount, form.value.taxCode, ratePpm.value);
  return side.value === 'expense' ? claimableTax(raw, category.value?.itcPct ?? 100) : raw;
});
const taxable = computed(() => !!form.value.taxCode && TAX_CODE_MAP[form.value.taxCode].taxable);
const taxDisplay = computed({
  get: () => form.value.taxAmount ?? toInput(autoTax.value, currency.value),
  set: (v: string) => (form.value.taxAmount = v),
});

// ---- split ----------------------------------------------------------------------
// One payment over several categories. The last line takes whatever's left of
// the amount until it's typed into, so a two-way split is one number.
interface SplitRow {
  key: number;
  categoryId: number | null;
  amount: string;
  taxCode: TaxCode | null;
  /** null = work it out from the line's amount */
  taxAmount: string | null;
  taxRatePpm: number | null;
  memo: string;
}
let splitKey = 0;
const splits = ref<SplitRow[] | null>(null);
const lastAuto = ref(true);
const isSplit = computed(() => !!splits.value && !isTransfer.value);
const total = computed(() => parseMoney(form.value.amount, currency.value) ?? 0);
const typed = (r: SplitRow) => parseMoney(r.amount, currency.value) ?? 0;

function lineAmount(i: number) {
  const rows = splits.value ?? [];
  if (i === rows.length - 1 && lastAuto.value) return Math.max(0, total.value - rows.slice(0, -1).reduce((t, r) => t + typed(r), 0));
  return typed(rows[i]);
}
const lineAmountText = (i: number) => (i === splits.value!.length - 1 && lastAuto.value ? toInput(lineAmount(i), currency.value) : splits.value![i].amount);
function setLineAmount(i: number, v: string) {
  splits.value![i].amount = v;
  if (i === splits.value!.length - 1) lastAuto.value = false;
}
const left = computed(() => total.value - (splits.value ?? []).reduce((t, _, i) => t + lineAmount(i), 0));
const leftText = computed(() =>
  left.value === 0 ? 'Adds up' : left.value > 0 ? `${formatMoney(left.value, currency.value)} left to split` : `${formatMoney(-left.value, currency.value)} too much`,
);

const splitCategoryOptions = computed(() =>
  usable(
    categories.value.filter((c) => c.kind === side.value),
    (splits.value ?? []).map((r) => r.categoryId),
  ).map((c) => ({ label: c.path, value: c.id, description: c.class === 'pnl' ? undefined : CLASS_INFO[c.class].label })),
);
const lineCategory = (r: SplitRow) => categories.value.find((c) => c.id === r.categoryId) ?? null;
const lineTaxOn = (r: SplitRow) => taxTracked.value && !(lineCategory(r) && CLASS_INFO[lineCategory(r)!.class].offBas);
const lineTaxable = (r: SplitRow) => !!r.taxCode && TAX_CODE_MAP[r.taxCode].taxable;
function lineRate(r: SplitRow) {
  if (lineRates.value.length) return r.taxRatePpm ?? booksLineRate() ?? session.books?.taxRatePpm;
  if (usIncome.value) return taxRates.value.find((x) => x.id === form.value.taxRateId)?.ratePpm ?? session.books?.taxRatePpm;
  return session.books?.taxRatePpm;
}
function lineAutoTax(i: number) {
  const r = splits.value![i];
  if (!lineTaxOn(r)) return 0;
  const raw = taxFromInclusive(lineAmount(i), r.taxCode, lineRate(r));
  return side.value === 'expense' ? claimableTax(raw, lineCategory(r)?.itcPct ?? 100) : raw;
}
const lineTaxText = (i: number) => splits.value![i].taxAmount ?? toInput(lineAutoTax(i), currency.value);
const splitTaxable = computed(() => (splits.value ?? []).some((r) => lineTaxOn(r) && lineTaxable(r)));

/** The category's usual tax code, as the single category gets it. */
function codeFor(categoryId: number | null) {
  const cat = categories.value.find((c) => c.id === categoryId);
  if (!cat?.taxCode) return null;
  const code = taxCodeOr(booksProfile().tax, taxKind.value, cat.taxCode);
  // An exempt customer isn't charged sales tax.
  return code === 'TAX' && usIncome.value && customer()?.taxExempt ? 'NON' : code;
}
function onLineCategory(r: SplitRow, id: number | null) {
  if (id === r.categoryId) return;
  r.categoryId = id;
  const code = codeFor(id);
  if (code) r.taxCode = code;
  r.taxAmount = null;
}

const blankLine = (): SplitRow => ({ key: ++splitKey, categoryId: null, amount: '', taxCode: null, taxAmount: null, taxRatePpm: booksLineRate(), memo: '' });

/** What's on the form becomes the first line; the second takes the rest. */
function startSplit() {
  const f = form.value;
  splits.value = [
    { key: ++splitKey, categoryId: f.categoryId, amount: f.amount, taxCode: f.taxCode, taxAmount: null, taxRatePpm: f.taxRatePpm, memo: '' },
    blankLine(),
  ];
  lastAuto.value = true;
  f.refund = false;
  errors.value = {};
}

function addLine() {
  const rows = splits.value!;
  // The line that was taking what's left keeps what it showed.
  if (lastAuto.value) rows[rows.length - 1].amount = lineAmountText(rows.length - 1);
  rows.push(blankLine());
  lastAuto.value = true;
}

function removeLine(i: number) {
  const rows = splits.value!;
  if (i === rows.length - 1) lastAuto.value = true;
  rows.splice(i, 1);
  if (rows.length === 1) unsplit(rows[0]);
}

/** Back to one category: the line left over fills the form. */
function unsplit(r: SplitRow) {
  const f = form.value;
  splits.value = null;
  f.categoryId = r.categoryId;
  // After the category's own code has come along (the watch below).
  void nextTick(() => {
    f.taxCode = r.taxCode ?? f.taxCode;
    f.taxAmount = r.taxAmount;
    f.taxRatePpm = r.taxRatePpm ?? booksLineRate();
  });
  if (!f.memo.trim() && r.memo.trim()) f.memo = r.memo.trim();
  errors.value = {};
}

async function loadSplits(entryId: number) {
  const lines = await api.listSplits(entryId);
  if (entryEditor.entry?.id !== entryId) return;
  splits.value = lines.map((l) => ({
    key: ++splitKey,
    categoryId: l.categoryId,
    amount: toInput(l.amount, currency.value),
    taxCode: l.taxCode,
    taxAmount: null,
    taxRatePpm: l.taxRatePpm ?? booksLineRate(),
    memo: l.memo ?? '',
  }));
  lastAuto.value = false;
  // Keep a hand-entered tax amount where it differs from the calculated one.
  lines.forEach((l, i) => {
    if (l.taxCode && l.taxAmount !== lineAutoTax(i)) splits.value![i].taxAmount = toInput(l.taxAmount, currency.value);
  });
}

/** The lines as the backend takes them; with tax amounts for a save, without for a schedule. */
function splitPayload(withTaxAmounts: boolean): SplitInput[] {
  return splits.value!.map((r, i) => ({
    categoryId: r.categoryId!,
    amount: lineAmount(i),
    memo: r.memo.trim() || null,
    ...(lineTaxOn(r)
      ? {
          taxCode: r.taxCode,
          ...(withTaxAmounts ? { taxAmount: r.taxAmount !== null && lineTaxable(r) ? parseMoney(r.taxAmount, currency.value) : null } : {}),
          ...(lineRates.value.length ? { taxRatePpm: r.taxRatePpm } : {}),
        }
      : {}),
  }));
}

// Picking a category brings its usual tax code along.
watch(
  () => form.value.categoryId,
  (id, prev) => {
    if (id === prev || !id) return;
    const cat = categories.value.find((c) => c.id === id);
    if (cat?.taxCode) {
      const code = taxCodeOr(booksProfile().tax, taxKind.value, cat.taxCode);
      // An exempt customer isn't charged sales tax.
      form.value.taxCode = code === 'TAX' && usSale.value && customer()?.taxExempt ? 'NON' : code;
      form.value.taxAmount = null;
    }
  },
);

const customer = () => contacts.value.find((c) => c.id === form.value.contactId);
// A customer brings their usual rate, and no tax when they're exempt (new sales only).
watch(
  () => form.value.contactId,
  (id, prev) => {
    if (id === prev || editing.value || !usSale.value) return;
    const c = customer();
    form.value.taxRateId = c?.taxRateId ?? null;
    if (c?.taxExempt && form.value.taxCode === 'TAX') form.value.taxCode = 'NON';
    form.value.taxAmount = null;
  },
);

// ---- rules -----------------------------------------------------------------------
// Typing a description that matches an import rule fills in its category (and
// contact) — only into empty fields, or ones an earlier suggestion filled.
const suggested = ref<{ pattern: string; categoryId: number; contactId: number | null } | null>(null);
let ruleTimer: ReturnType<typeof setTimeout> | undefined;

watch(
  () => [form.value.memo, isTransfer.value ? 'transfer' : side.value] as const,
  ([memo, kind]) => {
    clearTimeout(ruleTimer);
    if (kind === 'transfer' || editing.value || splits.value) return;
    ruleTimer = setTimeout(async () => {
      const text = memo.trim();
      const match = text.length >= 2 ? (await api.matchRules([{ text, kind }]).catch(() => [null]))[0] : null;
      if (form.value.memo.trim() !== text || isTransfer.value || side.value !== kind || splits.value) return;
      const prev = suggested.value;
      const ours = (field: 'categoryId' | 'contactId') => form.value[field] === null || (!!prev && form.value[field] === prev[field]);
      if (!match) {
        if (prev && form.value.categoryId === prev.categoryId) form.value.categoryId = null;
        if (prev?.contactId && form.value.contactId === prev.contactId) form.value.contactId = null;
        suggested.value = null;
        return;
      }
      if (prev?.categoryId === match.categoryId && prev.contactId === match.contactId) return;
      const canCategory = ours('categoryId');
      const canContact = !!match.contactId && ours('contactId');
      if (!canCategory && !canContact) return;
      if (canCategory) form.value.categoryId = match.categoryId;
      if (canContact) form.value.contactId = match.contactId;
      suggested.value = {
        pattern: match.pattern,
        categoryId: canCategory ? match.categoryId : -1,
        contactId: canContact ? match.contactId : null,
      };
    }, 250);
  },
);

/** Shown under the category while it still holds the rule's pick. */
const ruleHint = computed(() =>
  suggested.value && form.value.categoryId === suggested.value.categoryId ? `From your rule “${suggested.value.pattern}”` : '',
);

const title = computed(() => (editing.value ? `Edit ${labels.value.title}` : `New ${labels.value.title}`));

// ---- repeat ---------------------------------------------------------------------
const repeat = ref({ on: false, frequency: 'monthly' as Frequency });
const canRepeat = computed(() => !editing.value?.scheduleId);

async function loadLists() {
  [accounts.value, categories.value, contacts.value, taxRates.value] = await Promise.all([
    api.listAccounts(),
    api.listCategories(),
    api.listContacts(),
    session.books?.country === 'US' && session.books.taxEnabled ? api.listTaxRates() : Promise.resolve([]),
  ]);
}

function defaultAccount(kind: EntryKind) {
  const remembered = lastUsed[kind]?.accountId;
  const active = accounts.value.filter((a) => !a.archived && a.id !== entryEditor.toAccountId);
  if (remembered && active.some((a) => a.id === remembered)) return remembered;
  if (kind === 'transfer' || kind === 'income') return active.find((a) => a.kind === 'bank')?.id ?? active[0]?.id ?? null;
  return active[0]?.id ?? null;
}

function reset() {
  errors.value = {};
  pendingFiles.value = [];
  newContact.value = null;
  suggested.value = null;
  clearTimeout(ruleTimer);
  repeat.value = { on: false, frequency: 'monthly' };
  splits.value = null;
  lastAuto.value = true;
  const e = entryEditor.entry;
  if (e) {
    form.value = {
      kind: e.kind,
      amount: toInput(e.amount, currency.value),
      date: e.date,
      accountId: e.accountId,
      toAccountId: e.toAccountId,
      categoryId: e.categoryId,
      refund: !!e.refund,
      contactId: e.contactId,
      memo: e.memo ?? '',
      taxCode: e.taxCode,
      taxAmount: null,
      taxRateId: e.taxRateId ?? null,
      taxRatePpm: e.taxRatePpm ?? booksLineRate(),
    };
    if (e.splitCount) {
      void loadSplits(e.id).catch((err) => toast({ title: "Couldn't load the split", content: errorMessage(err), tone: 'error' }));
      return;
    }
    // Keep a hand-entered GST amount if it differs from the calculated one.
    void nextTick(() => {
      if (e.taxCode && e.taxAmount !== autoTax.value) form.value.taxAmount = toInput(e.taxAmount, currency.value);
    });
    return;
  }
  const kind = entryEditor.kind;
  const draft = entryEditor.draft;
  form.value = {
    kind,
    amount: draft?.amount ? toInput(draft.amount, currency.value) : '',
    date: draft?.date ?? lastUsed[kind]?.date ?? today(),
    accountId: entryEditor.accountId ?? defaultAccount(kind),
    toAccountId: entryEditor.toAccountId,
    categoryId: draft?.categoryId ?? null,
    refund: false,
    contactId: null,
    memo: draft?.memo ?? '',
    taxCode: null,
    taxAmount: null,
    taxRateId: null,
    taxRatePpm: booksLineRate(),
  };
}

watch(
  () => entryEditor.visible,
  async (open) => {
    if (!open) return;
    await loadLists();
    reset();
    await nextTick();
    amountField.value?.focus();
  },
);

// Switching type keeps what still makes sense and clears what doesn't.
watch(
  () => form.value.kind,
  (kind, prev) => {
    if (kind === prev) return;
    if (kind !== 'transfer') form.value.toAccountId = null;
    if (kind === 'transfer') (form.value.categoryId = null), (form.value.refund = false), (splits.value = null);
    errors.value = {};
  },
);
// A category on the wrong side for what it now is can't stay.
watch(side, (now, prev) => {
  if (now === prev) return;
  const cat = categories.value.find((c) => c.id === form.value.categoryId);
  if (cat && cat.kind !== now) form.value.categoryId = null;
  for (const r of splits.value ?? []) if (lineCategory(r) && lineCategory(r)!.kind !== now) r.categoryId = null;
});

watch(
  () => form.value.accountId,
  (id) => {
    if (id !== null && id === form.value.toAccountId) form.value.toAccountId = null;
  },
);

function close() {
  entryEditor.visible = false;
}

function showHistory() {
  const id = editing.value?.id;
  close();
  if (id) void router.push({ path: '/activity', query: { table: 'entries', id } });
}

function validate() {
  const f = form.value;
  const amount = parseMoney(f.amount, currency.value);
  errors.value = {
    amount: amount === null || amount <= 0 ? 'Enter an amount greater than zero.' : undefined,
    accountId: f.accountId ? undefined : 'Choose an account.',
    toAccountId: isTransfer.value && !f.toAccountId ? 'Choose where the money goes.' : undefined,
    categoryId: !isTransfer.value && !isSplit.value && !f.categoryId ? 'Choose a category.' : undefined,
    splits: isSplit.value ? splitError(amount ?? 0) : undefined,
    taxAmount:
      isSplit.value ? undefined
      : taxOn.value && taxable.value && f.taxAmount !== null && (parseMoney(f.taxAmount, currency.value) ?? -1) < 0
        ? `Enter the ${tax.value?.short} amount.`
        : taxOn.value && f.taxAmount !== null && (parseMoney(f.taxAmount, currency.value) ?? 0) > (amount ?? 0)
          ? `${tax.value?.name} can't be more than the amount.`
          : undefined,
  };
  return Object.values(errors.value).some(Boolean) ? null : amount!;
}

function splitError(amount: number) {
  const rows = splits.value!;
  if (rows.some((r) => !r.categoryId)) return 'Choose a category for each line.';
  if (rows.some((_, i) => lineAmount(i) <= 0)) return 'Give each line an amount, or remove it.';
  if (amount > 0 && left.value !== 0) return `The lines come to ${formatMoney(amount - left.value, currency.value)}, not ${formatMoney(amount, currency.value)}. Change a line so they match.`;
  for (const [i, r] of rows.entries()) {
    if (!r.taxAmount || !lineTaxOn(r) || !lineTaxable(r)) continue;
    const t = parseMoney(r.taxAmount, currency.value);
    if (t === null || t < 0) return `Enter the ${tax.value?.short} amount on line ${i + 1}.`;
    if (t > lineAmount(i)) return `${tax.value?.name} on line ${i + 1} can't be more than the line.`;
  }
  return undefined;
}

async function save(andNew = false) {
  const amount = validate();
  if (amount === null) return;
  const f = form.value;
  saving.value = true;
  try {
    const id = await api.saveEntry({
      id: editing.value?.id,
      updatedAt: editing.value?.updatedAt,
      kind: f.kind,
      amount,
      date: f.date,
      accountId: f.accountId!,
      toAccountId: isTransfer.value ? f.toAccountId : null,
      categoryId: isTransfer.value || isSplit.value ? null : f.categoryId,
      refund: !isTransfer.value && !isSplit.value && f.refund,
      contactId: isTransfer.value ? null : f.contactId,
      memo: f.memo,
      ...(isSplit.value
        ? { splits: splitPayload(true), ...(usIncome.value ? { taxRateId: f.taxRateId } : {}) }
        : taxOn.value
        ? {
            taxCode: f.taxCode,
            taxAmount: f.taxAmount !== null && taxable.value ? parseMoney(f.taxAmount, currency.value) : null,
            ...(usSale.value ? { taxRateId: f.taxRateId } : {}),
            ...(lineRated.value ? { taxRatePpm: f.taxRatePpm } : {}),
          }
        : {}),
    });
    lastUsed[f.kind] = { accountId: f.accountId, date: f.date };
    // The transaction is saved either way; say so if a receipt didn't make it.
    for (const file of pendingFiles.value) {
      await api.addAttachment({ entryId: id }, file).catch((e) =>
        toast({ title: `Couldn't attach ${file.name}`, content: errorMessage(e), tone: 'error' }));
    }
    pendingFiles.value = [];
    let repeated = '';
    if (repeat.value.on && canRepeat.value) {
      const cat = categories.value.find((c) => c.id === (isSplit.value ? splits.value![0].categoryId : f.categoryId));
      const who = contacts.value.find((c) => c.id === f.contactId)?.name;
      await api.saveSchedule({
        kind: 'entry',
        name: f.memo.trim() || who || cat?.name || (isTransfer.value ? 'Transfer' : 'Transaction'),
        frequency: repeat.value.frequency,
        startDate: nextOccurrence(f.date, repeat.value.frequency),
        payload: {
          kind: f.kind,
          amount,
          accountId: f.accountId,
          toAccountId: isTransfer.value ? f.toAccountId : null,
          categoryId: isTransfer.value || isSplit.value ? null : f.categoryId,
          refund: !isTransfer.value && !isSplit.value && f.refund,
          contactId: isTransfer.value ? null : f.contactId,
          memo: f.memo || null,
          ...(isSplit.value
            ? { splits: splitPayload(false), ...(usIncome.value ? { taxRateId: f.taxRateId } : {}) }
            : {
                ...(taxOn.value ? { taxCode: f.taxCode } : {}),
                ...(usSale.value ? { taxRateId: f.taxRateId } : {}),
                ...(lineRated.value ? { taxRatePpm: f.taxRatePpm } : {}),
              }),
        },
      });
      repeated = ` Repeats ${FREQUENCY_OPTIONS.find((o) => o.value === repeat.value.frequency)!.label.toLowerCase()}.`;
    }
    toast({
      title: editing.value ? 'Transaction updated' : `${labels.value.title[0].toUpperCase()}${labels.value.title.slice(1)} saved`,
      content: repeated.trim() || undefined,
      tone: 'success',
    });
    if (andNew) {
      entryEditor.entry = null;
      entryEditor.draft = null;
      entryEditor.kind = f.kind;
      entryEditor.accountId = f.accountId;
      entryEditor.toAccountId = null;
      await loadLists();
      reset();
      await nextTick();
      amountField.value?.focus();
    } else {
      close();
    }
  } catch (e) {
    toast({ title: "Couldn't save", content: errorMessage(e), tone: 'error' });
  } finally {
    saving.value = false;
  }
}

async function remove() {
  const e = editing.value;
  if (!e) return;
  const ok = await confirmModal({
    title: 'Delete this transaction?',
    content: `${formatMoney(e.amount, currency.value)} on ${e.date}. This can't be undone.`,
    primaryActionLabel: 'Delete',
    primaryActionType: 'destructive',
    secondaryActionLabel: 'Cancel',
  });
  if (!ok) return;
  try {
    await api.deleteEntry(e.id);
    toast({ title: 'Transaction deleted' });
    close();
  } catch (err) {
    toast({ title: "Couldn't delete", content: errorMessage(err), tone: 'error' });
  }
}

async function addContact() {
  const name = newContact.value?.name.trim();
  if (!name) return;
  try {
    const id = await api.saveContact({ name, kind: side.value === 'income' ? 'customer' : 'vendor' });
    contacts.value = await api.listContacts();
    form.value.contactId = id;
    newContact.value = null;
  } catch (e) {
    toast({ title: "Couldn't add contact", content: errorMessage(e), tone: 'error' });
  }
}
</script>

<template>
  <Modal
    :visible="entryEditor.visible"
    :title="title"
    :loading="saving"
    :primary-action="{ label: 'Save', onAction: () => save(false) }"
    :secondary-actions="editing ? [{ label: 'Cancel', onAction: close }] : [{ label: 'Save & new', onAction: () => save(true) }]"
    :tertiary-actions="editing ? [{ label: 'Delete', type: 'destructive', onAction: remove }, { label: 'History', onAction: showHistory }] : []"
    :dialog-style="{ width: '560px' }"
    @close="close"
  >
    <ModalSection>
      <FormLayout>
        <SegmentedControl v-model="form.kind" :options="kindOptions" full-width />
        <ToggleSwitch
          v-if="!isTransfer && !isSplit"
          v-model="form.refund"
          :label="refundLabel"
          :help-text="form.refund ? `Comes off the ${side} category you pick${taxOn ? `, and off its ${tax?.short}` : ''}.` : ''"
        />

        <FormLayoutGroup>
          <TextField
            inputmode="decimal"
            ref="amountField"
            v-model="form.amount"
            label="Amount"
            :prefix="currency"
            placeholder="0.00"
            align="right"
            required
            :error="errors.amount"
            @keydown.enter="save(false)"
          />
          <DatePicker v-model="form.date" type="date" model-format="YYYY-MM-DD" label="Date" required />
        </FormLayoutGroup>

        <FormLayoutGroup>
          <Select
            v-model="form.accountId"
            :label="labels.account"
            :options="accountOptions"
            show-description
            required
            :error="errors.accountId"
          />
          <Select
            v-if="isTransfer"
            v-model="form.toAccountId"
            label="To"
            :options="toAccountOptions"
            show-description
            required
            :error="errors.toAccountId"
          />
          <Select
            v-else-if="!isSplit"
            v-model="form.categoryId"
            :label="form.refund ? `${side === 'income' ? 'Income' : 'Expense'} category` : 'Category'"
            :options="categoryOptions"
            searchable
            show-description
            required
            :help-text="ruleHint"
            :error="errors.categoryId"
          />
        </FormLayoutGroup>

        <div v-if="!isTransfer && !isSplit && !form.refund" class="SplitLink">
          <Button type="plain" size="small" icon="mdi:call-split" @click="startSplit">Split across categories</Button>
        </div>

        <div v-if="isSplit && splits" class="Split">
          <div class="Split__head subdued">
            <span>Category</span>
            <span class="num">Amount</span>
            <span />
          </div>
          <div v-for="(row, i) in splits" :key="row.key" class="SplitLine">
            <div class="SplitLine__main">
              <Select
                :model-value="row.categoryId"
                :options="splitCategoryOptions"
                searchable
                show-description
                placeholder="Category"
                @update:model-value="(v: number | null) => onLineCategory(row, v)"
              />
              <TextField
                inputmode="decimal"
                :model-value="lineAmountText(i)"
                align="right"
                placeholder="0.00"
                @update:model-value="(v: string | number | null) => setLineAmount(i, String(v ?? ''))"
                @keydown.enter="save(false)"
              />
              <Button type="plain" icon="mdi:close" tooltip="Remove line" @click="removeLine(i)" />
            </div>
            <div class="SplitLine__meta">
              <template v-if="lineTaxOn(row)">
                <Select v-model="row.taxCode" :options="taxOptions" size="small" class="SplitLine__code" @update:model-value="row.taxAmount = null" />
                <TextField
                  inputmode="decimal"
                  :model-value="lineTaxText(i)"
                  size="small"
                  :prefix="tax?.short"
                  align="right"
                  :disabled="!lineTaxable(row)"
                  class="SplitLine__tax"
                  @update:model-value="(v: string | number | null) => (row.taxAmount = String(v ?? ''))"
                />
                <Select
                  v-if="lineRates.length && lineTaxable(row)"
                  v-model="row.taxRatePpm"
                  :options="lineRates"
                  size="small"
                  class="SplitLine__code"
                  @update:model-value="row.taxAmount = null"
                />
              </template>
              <TextField v-model="row.memo" size="small" placeholder="What this line was for (optional)" class="SplitLine__memo" />
            </div>
          </div>
          <div class="Split__foot">
            <Button type="plain" size="small" icon="mdi:plus" @click="addLine">Add line</Button>
            <span class="money" :class="left === 0 ? 'Split__ok' : 'Split__off'">{{ leftText }}</span>
          </div>
          <p v-if="errors.splits" class="Split__error">{{ errors.splits }}</p>
        </div>

        <FormLayoutGroup v-if="taxOn && !isSplit">
          <Select v-model="form.taxCode" label="Tax code" :options="taxOptions" show-description @update:model-value="form.taxAmount = null" />
          <TextField
            inputmode="decimal"
            v-model="taxDisplay"
            :label="`${tax?.name} included`"
            :prefix="currency"
            align="right"
            :disabled="!taxable"
            :error="errors.taxAmount"
            :help-text="form.taxAmount !== null ? 'Entered by hand' : taxable ? `Worked out at ${ratePercent(ratePpm ?? 0)}%` : ''"
          />
        </FormLayoutGroup>
        <Select
          v-if="lineRated && taxable && !isSplit"
          v-model="form.taxRatePpm"
          :label="`${tax?.short} rate`"
          :options="lineRates"
          @update:model-value="form.taxAmount = null"
        />
        <Select
          v-if="(isSplit ? usIncome && splitTaxable : usSale && taxable) && (taxRates.length || form.taxRateId !== null)"
          v-model="form.taxRateId"
          label="Sales tax rate"
          :options="rateOptions"
          @update:model-value="form.taxAmount = null"
        />

        <div v-if="!isTransfer" class="Contact">
          <div v-if="newContact" class="Contact__new">
            <TextField
              v-model="newContact.name"
              :label="`New ${side === 'income' ? 'customer' : 'vendor'}`"
              placeholder="Name"
              @keydown.enter.prevent="addContact"
            />
            <Button type="primary" @click="addContact">Add</Button>
            <Button type="plain" @click="newContact = null">Cancel</Button>
          </div>
          <div v-else class="Contact__pick">
            <Select
              v-model="form.contactId"
              :label="`${labels.contact} (optional)`"
              :option-groups="contactGroups"
              :options="[]"
              searchable
              clearable
              placeholder="No one in particular"
            />
            <Button icon="mdi:account-plus-outline" tooltip="Add a new contact" @click="newContact = { name: '' }" />
          </div>
        </div>

        <p v-if="offBas && category && !isSplit" class="subdued OffBas">
          {{ CLASS_INFO[category.class].label }}: not counted as {{ side === 'income' ? 'income' : 'an expense' }} and left off the BAS.
        </p>

        <TextField v-model="form.memo" label="Description (optional)" placeholder="What was it for?" @keydown.enter="save(false)" />

        <Attachments
          :owner="editing ? { entryId: editing.id } : null"
          v-model:pending="pendingFiles"
          :active="entryEditor.visible"
        />

        <div v-if="canRepeat" class="Repeat">
          <ToggleSwitch v-model="repeat.on" :label="editing ? 'Repeat this from here on' : 'Repeat this'" />
          <Select v-if="repeat.on" v-model="repeat.frequency" :options="FREQUENCY_OPTIONS" size="small" />
        </div>
        <p v-else class="subdued OffBas">Created by a recurring schedule. Change future ones under Recurring.</p>
      </FormLayout>
    </ModalSection>
  </Modal>
</template>

<style scoped>
.SplitLink {
  margin-top: -8px;
}

.Split {
  --cols: minmax(0, 1fr) 130px 32px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.Split__head,
.SplitLine__main {
  display: grid;
  grid-template-columns: var(--cols);
  gap: 8px;
  align-items: start;
}

.Split__head {
  font-size: 12px;
  margin-bottom: -4px;
}

.Split__head .num {
  text-align: right;
}

.SplitLine {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-bottom: 10px;
  border-bottom: 1px solid var(--octans-border);
}

.SplitLine__meta {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  /* Lines up under the category, clear of the remove button. */
  padding-right: 40px;
}

.SplitLine__code {
  width: 150px;
}

.SplitLine__tax {
  width: 110px;
}

.SplitLine__memo {
  flex: 1;
  min-width: 160px;
}

.Split__foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.Split__ok {
  color: var(--octans-text-success);
}

.Split__off {
  color: var(--octans-text-warning);
}

.Split__error {
  margin: 0;
  font-size: 12px;
  color: var(--octans-text-error);
}

.OffBas {
  font-size: 12px;
  margin: 0;
}

.Repeat {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 32px;
}

.Contact__pick,
.Contact__new {
  display: flex;
  align-items: flex-end;
  gap: 8px;
}

.Contact__pick > :first-child,
.Contact__new > :first-child {
  flex: 1;
  min-width: 0;
}
</style>
