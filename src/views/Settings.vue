<script setup lang="ts">
import { VAT_QUARTERS } from '../shared/uk';
import { caProvTax } from '../shared/canada';
import { computed, ref, watch } from 'vue';
import {
  Button,
  Icon,
  Card,
  CardSection,
  DatePicker,
  FormLayout,
  FormLayoutGroup,
  Page,
  SegmentedControl,
  Select,
  TextField,
  ToggleSwitch,
  confirmModal,
  toast,
} from '@octans/ui';
import { api, errorMessage, type Books } from '../lib/api';
import { appSettingsPanel } from '../lib/appSettings';
import { backupBooks, closeBooks, runScheduledBackup } from '../lib/books';
import type { BackupEvery, BackupPlan } from '../shared/backups';
import { formatDay, today } from '../lib/dates';
import { joinYearStart, splitYearStart, YEAR_START_DAYS } from '../lib/periods';
import { MONTHS, booksProfile, session } from '../lib/session';
import { DATE_FORMATS, PAPER, PAPER_SIZES } from '../shared/countries';
import { formatDocNumber, hasYearToken } from '../shared/numbering';
import { CURRENCY_DISPLAYS, formatMoney, parseRate, ratePercent } from '../lib/money';
import ThemeSwitch from '../components/ThemeSwitch.vue';
import TradingNames from '../components/TradingNames.vue';
import SalesTaxRates from '../components/SalesTaxRates.vue';

type Form = Omit<
  Books,
  'path' | 'internal' | 'country' | 'currency' | 'taxRatePpm' | 'caQuickRatePpm' | 'lockDate' | 'invoiceNext' | 'paymentTermsDays' | 'billNext' | 'quoteNext' | 'creditNext'
> & {
  invoiceNext: string;
  paymentTermsDays: string;
  /** Percent, as typed; only where the rate is the person's to set (US). */
  taxRate: string;
  /** Canada Quick Method remittance rate %, as typed. */
  caQuickRate: string;
};

const books = computed(() => session.books!);
const BOOKS_COLORS = ['#2d8c49', '#2f6fde', '#7c3aed', '#db2777', '#dc2626', '#ea580c', '#ca8a04', '#0891b2'];

const form = ref<Form>(fromBooks(books.value));
const saving = ref(false);
const nameError = ref<string | null>(null);

function fromBooks(c: Books): Form {
  return {
    name: c.name,
    fiscalYearStart: c.fiscalYearStart,
    taxEnabled: c.taxEnabled,
    taxId: c.taxId,
    taxBasis: c.taxBasis,
    taxPeriod: c.taxPeriod,
    pricesIncludeTax: c.pricesIncludeTax,
    invoicePrefix: c.invoicePrefix,
    quotePrefix: c.quotePrefix,
    creditPrefix: c.creditPrefix,
    billPrefix: c.billPrefix,
    invoiceNext: String(c.invoiceNext),
    paymentTermsDays: String(c.paymentTermsDays),
    currencyDisplay: c.currencyDisplay,
    documentCurrencyDisplay: c.documentCurrencyDisplay,
    dateFormat: c.dateFormat,
    paperSize: c.paperSize,
    taxRate: ratePercent(c.taxRatePpm),
    color: c.color,
    logo: c.logo,
    homeState: c.homeState,
    lutNumber: c.lutNumber,
    vatQuarters: c.vatQuarters,
    taxRateName: c.taxRateName,
    basOnline: c.basOnline,
    basLodgment: c.basLodgment,
    gstCycle: c.gstCycle,
    taxName: c.taxName,
    taxClaimable: c.taxClaimable,
    resetNumberingYearly: c.resetNumberingYearly,
    provTaxEnabled: c.provTaxEnabled,
    provTaxId: c.provTaxId,
    caQuickMethod: c.caQuickMethod,
    caQuickRate: ratePercent(c.caQuickRatePpm),
    documentLocale: c.documentLocale,
    ukMtdItsa: c.ukMtdItsa,
  };
}

watch(books, (c) => (form.value = fromBooks(c)));

const fyMonth = computed({
  get: () => splitYearStart(form.value.fiscalYearStart).month,
  set: (m: number) => (form.value.fiscalYearStart = joinYearStart(m, splitYearStart(form.value.fiscalYearStart).day)),
});
const fyDay = computed({
  get: () => splitYearStart(form.value.fiscalYearStart).day,
  set: (d: number) => (form.value.fiscalYearStart = joinYearStart(splitYearStart(form.value.fiscalYearStart).month, d)),
});

const changed = computed(() => JSON.stringify(form.value) !== JSON.stringify(fromBooks(books.value)));

/** Each choice shown as it looks in these books' currency: '$1,500.00', 'A$1,500.00', 'AUD 1,500.00'. */
const currencyDisplayOptions = computed(() =>
  CURRENCY_DISPLAYS.map((d) => ({ label: formatMoney(150_000, books.value.currency, d), value: d })),
);
const paperSizeOptions = PAPER_SIZES.map((p) => ({ label: PAPER[p].label, value: p }));
const dateFormatOptions = DATE_FORMATS.map((f) => ({ label: formatDay('2026-05-10', f), value: f }));
const monthOptions = MONTHS.map((m, i) => ({ label: m, value: i + 1 }));
const profile = computed(() => booksProfile());
const subdivisionOptions = computed(() => {
  const sub = profile.value.subdivisions;
  if (!sub) return [];
  return [
    { label: sub.blankLabel, value: '' },
    ...sub.options.map((o) => ({ label: books.value.country === 'IN' ? `${o.name} (${o.code})` : o.name, value: o.code })),
  ];
});
const frequencyOptions = computed(() => profile.value.tax?.frequencies ?? []);
const rateError = ref<string | null>(null);
const BAS_LODGMENT_OPTIONS = [
  { label: 'Paper / standard dates', value: 'standard', description: 'Due 28 Oct, 28 Feb, 28 Apr, 28 Jul.' },
  { label: 'Online myself (+2 weeks)', value: 'online', description: 'Due 11 Nov, 28 Feb, 12 May, 11 Aug.' },
  { label: 'Registered tax or BAS agent (+4 weeks)', value: 'agent', description: 'Due 25 Nov, 28 Feb, 26 May, 25 Aug.' },
];
const NZ_GST_CYCLE_OPTIONS = [
  { label: 'Odd months (Jan, Mar, May, Jul, Sep, Nov)', value: 'odd' },
  { label: 'Even months (Feb, Apr, Jun, Aug, Oct, Dec)', value: 'even' },
];
/** NZ 6-monthly periods follow the balance date; 2-monthly can end in odd or even months. */
const periodHint = computed(() => {
  if (profile.value.tax?.report !== 'nz-gst' || form.value.taxPeriod !== 'six-monthly') return '';
  const start = splitYearStart(form.value.fiscalYearStart).month;
  const ends = Array.from({ length: 2 }, (_, i) => MONTHS[(start - 2 + 6 * (i + 1) + 12) % 12].slice(0, 3));
  return `Periods end in ${ends.join(', ')}, lined up with your balance date. Change the financial year start to move them.`;
});
const nextInvoicePreview = computed(() =>
  formatDocNumber(form.value.invoicePrefix, Math.max(1, Number(form.value.invoiceNext) || 1), today(), form.value.fiscalYearStart),
);
const prefixHasYear = computed(() => hasYearToken(form.value.invoicePrefix));
const caProv = computed(() => (books.value.country === 'CA' ? caProvTax(form.value.homeState) : null));
const DOCUMENT_LOCALE_OPTIONS = [
  { label: 'Country default', value: '' },
  { label: 'English (Australia) — 1,234.56', value: 'en-AU' },
  { label: 'English (Canada) — 1,234.56', value: 'en-CA' },
  { label: 'French (Canada) — 1 234,56', value: 'fr-CA' },
  { label: 'English (UK) — 1,234.56', value: 'en-GB' },
  { label: 'English (Ireland) — 1,234.56', value: 'en-IE' },
  { label: 'English (India) — 1,23,456.00', value: 'en-IN' },
  { label: 'English (New Zealand) — 1,234.56', value: 'en-NZ' },
  { label: 'English (Singapore) — 1,234.56', value: 'en-SG' },
  { label: 'English (US) — 1,234.56', value: 'en-US' },
  { label: 'English (South Africa) — 1 234,56', value: 'en-ZA' },
  { label: 'German (Germany) — 1.234,56', value: 'de-DE' },
  { label: 'French (France) — 1 234,56', value: 'fr-FR' },
];
const taxIdProblem = computed(() => profile.value.taxId.check(form.value.taxId));

async function chooseLogo() {
  const path = await tiny.dialog.openFile({ types: ['png', 'jpg', 'jpeg', 'svg', 'webp'] });
  if (!path) return;
  try {
    form.value.logo = await api.readLogo(path);
  } catch (e) {
    toast({ title: "Couldn't use that image", content: errorMessage(e), tone: 'error' });
  }
}

function reveal() {
  void tiny.app.shell.reveal(books.value.path);
}

async function save() {
  nameError.value = form.value.name.trim() ? null : 'Enter your name.';
  const ppm = parseRate(form.value.taxRate);
  rateError.value = profile.value.tax?.rateEditable && form.value.taxEnabled && ppm === null ? 'Enter a rate between 0% and 50%, like 8.875.' : null;
  if (nameError.value || rateError.value) return;
  saving.value = true;
  try {
    const { taxRate: _, caQuickRate, ...rest } = form.value;
    const quickPpm = parseRate(caQuickRate);
    session.books = await api.updateSettings({
      ...rest,
      ...(profile.value.tax?.rateEditable && ppm !== null ? { taxRatePpm: ppm } : {}),
      ...(books.value.country === 'CA' && quickPpm !== null ? { caQuickRatePpm: quickPpm } : {}),
      invoiceNext: Number(form.value.invoiceNext),
      paymentTermsDays: Number(form.value.paymentTermsDays),
    });
    toast({ title: 'Settings saved', tone: 'success' });
  } catch (e) {
    toast({ title: "Couldn't save settings", content: errorMessage(e), tone: 'error' });
  } finally {
    saving.value = false;
  }
}

// ---- scheduled backups --------------------------------------------------------

const BACKUP_OPTIONS: { label: string; value: BackupEvery }[] = [
  { label: 'Off', value: 'off' },
  { label: 'Every day', value: 'day' },
  { label: 'Every week', value: 'week' },
  { label: 'Every month', value: 'month' },
];

const backupPlan = ref<BackupPlan>({ every: 'off', folder: '' });
watch(() => books.value.path, async () => {
  backupPlan.value = await api.backupPlan();
}, { immediate: true });

async function saveBackup(plan: BackupPlan) {
  try {
    await api.setBackupPlan(plan);
    backupPlan.value = plan;
    await runScheduledBackup();
  } catch (e) {
    toast({ title: "Couldn't save settings", content: errorMessage(e), tone: 'error' });
  }
}

/** Turning backups on needs somewhere to put them; cancelling the picker leaves them off. */
const backupEvery = computed<BackupEvery>({
  get: () => backupPlan.value.every,
  set: async (every) => {
    const folder = every !== 'off' && !backupPlan.value.folder ? await tiny.dialog.pickFolder() : backupPlan.value.folder;
    if (folder === null) return;
    void saveBackup({ every, folder });
  },
});

async function chooseBackupFolder() {
  const folder = await tiny.dialog.pickFolder();
  if (!folder) return;
  void saveBackup({ folder, every: backupPlan.value.every === 'off' ? 'week' : backupPlan.value.every });
}

// ---- lock date ----------------------------------------------------------------

const newLock = ref<string>();

async function setLock(date: string | null) {
  if (date === null) {
    const ok = await confirmModal({
      title: 'Remove the lock?',
      content: 'Anything before the lock date becomes editable again. Changing it can make your books disagree with what you lodged.',
      primaryActionLabel: 'Remove lock',
      primaryActionType: 'destructive',
      secondaryActionLabel: 'Cancel',
    });
    if (!ok) return;
  }
  try {
    session.books = await api.updateSettings({ lockDate: date });
    newLock.value = undefined;
    toast({ title: date ? `Locked up to ${formatDay(date)}` : 'Lock removed' });
  } catch (e) {
    toast({ title: errorMessage(e), tone: 'error' });
  }
}
</script>

<template>
  <Page title="Settings" size="fullWidth">
    <div class="Stack">
      <Card title="Books">
        <CardSection>
          <FormLayout>
            <TextField v-model="form.name" label="Your name" required :error="nameError" help-text="Your legal name. Documents show one of your trading names." />
            <div>
              <div class="Label">Country</div>
              <p class="Flush">{{ profile.name }} · {{ books.currency }}</p>
              <p class="subdued Help">Set when the books were made. It decides the currency and tax rules.</p>
            </div>
            <FormLayoutGroup>
              <Select
                v-model="form.currencyDisplay"
                label="Amounts in the app"
                :options="currencyDisplayOptions"
                help-text="Lists, reports and the dashboard."
              />
              <Select
                v-model="form.documentCurrencyDisplay"
                label="Amounts on documents"
                :options="currencyDisplayOptions"
                help-text="Invoices, statements and their emails, for people who may not know your currency."
              />
            </FormLayoutGroup>
            <Select
              v-model="form.dateFormat"
              label="Dates"
              :options="dateFormatOptions"
              help-text="In the app, in date fields, and on your invoices and statements."
            />
            <Select
              v-model="form.paperSize"
              label="Paper size"
              :options="paperSizeOptions"
              help-text="For invoices, statements, reports and tax forms you print or save as PDF."
            />
            <Select
              v-model="form.documentLocale"
              label="Document number &amp; date locale"
              :options="DOCUMENT_LOCALE_OPTIONS"
              help-text="Controls how numbers and dates are formatted on printed invoices and PDFs, independent of your computer's OS locale."
            />
            <FormLayoutGroup>
              <Select v-model="fyMonth" label="Financial year starts" :options="monthOptions" />
              <Select v-model="fyDay" label="Day" :options="YEAR_START_DAYS" />
            </FormLayoutGroup>
            <TextField
              v-model="form.taxId"
              :label="profile.taxId.label"
              :placeholder="profile.taxId.placeholder"
              :error="taxIdProblem ?? undefined"
              help-text="Shown on your invoices."
            />
            <Select
              v-if="profile.subdivisions"
              v-model="form.homeState"
              :label="profile.subdivisions.label"
              :options="subdivisionOptions"
              :help-text="profile.subdivisions.homeHelp(form.homeState)"
            />
            <div>
              <div class="Label">Logo</div>
              <div class="Logo">
                <span class="Logo__tile">
                  <img v-if="form.logo" :src="form.logo" alt="" />
                  <Icon v-else icon="mdi:image-outline" class="subdued" />
                </span>
                <Button icon="mdi:image-outline" @click="chooseLogo">{{ form.logo ? 'Change…' : 'Choose image…' }}</Button>
                <Button v-if="form.logo" type="plain" @click="form.logo = ''">Remove</Button>
              </div>
              <p class="subdued Help">Shown top left instead of the Tiny Tally logo. Square images work best. Logos on documents come from the trading name or template.</p>
            </div>
            <div>
              <div class="Label">Colour</div>
              <div class="Swatches">
                <button
                  type="button"
                  class="Swatch Swatch--none"
                  :class="{ 'Swatch--on': !form.color }"
                  aria-label="No colour"
                  title="No colour"
                  @click="form.color = ''"
                />
                <button
                  v-for="c in BOOKS_COLORS"
                  :key="c"
                  type="button"
                  class="Swatch"
                  :class="{ 'Swatch--on': form.color === c }"
                  :style="{ background: c }"
                  :aria-label="c"
                  @click="form.color = c"
                />
                <label class="Swatch Swatch--custom" :style="{ background: form.color || undefined }" title="Pick any colour">
                  <input :value="form.color || '#2d8c49'" type="color" @input="form.color = ($event.target as HTMLInputElement).value" />
                </label>
              </div>
              <p class="subdued Help">A stripe down the left of the menu, so you can tell your books apart with several open.</p>
            </div>
          </FormLayout>
        </CardSection>
      </Card>

      <TradingNames />

      <Card v-if="profile.tax" :title="profile.tax.report === 'bas' ? 'GST & BAS' : profile.tax.report === 'nz-gst' ? 'GST' : profile.tax.name">
        <CardSection>
          <FormLayout>
            <ToggleSwitch v-model="form.taxEnabled" :label="profile.tax.registered.label" />
            <template v-if="form.taxEnabled">
              <TextField
                v-if="profile.tax.nameEditable"
                v-model="form.taxName"
                label="Tax name"
                placeholder="e.g. VAT, GST, Sales tax"
                help-text="Shown on invoices, transactions and reports."
              />
              <TextField
                v-if="profile.tax.rateEditable"
                v-model="form.taxRate"
                label="Rate"
                suffix="%"
                inputmode="decimal"
                :error="rateError"
                :help-text="books.country === 'IN' ? 'Charged on taxable sales. Most professional services are 18%.' : books.country === 'OTHER' ? 'Charged on taxable sales and purchases.' : 'Your combined state and local rate. Charged on taxable sales.'"
              />
              <ToggleSwitch
                v-if="profile.tax.claimableEditable"
                v-model="form.taxClaimable"
                label="Claim back tax paid on purchases"
                help-text="Turn on for VAT or GST systems. Turn off for sales tax only charged on sales."
              />
              <TextField
                v-if="books.country === 'IN'"
                v-model="form.lutNumber"
                label="Letter of Undertaking reference"
                placeholder="ARN from Form RFD-11"
                help-text="Printed on exports without GST. File a new one on the GST portal each financial year."
              />
              <TextField
                v-if="books.country === 'US'"
                v-model="form.taxRateName"
                label="Name of this rate"
                placeholder="e.g. Brooklyn, NY"
                help-text="Shown beside other rates you add below, and on the Sales tax report."
              />
              <div v-if="!profile.tax.accrualOnly">
                <div class="Label">Accounting basis</div>
                <SegmentedControl
                  v-model="form.taxBasis"
                  :options="[{ label: 'Cash', value: 'cash' }, { label: 'Accrual', value: 'accrual' }]"
                />
                <p v-if="books.country === 'GB'" class="subdued Hint">
                  Accrual: report VAT when you invoice or are billed, the usual way. Cash: report it when money changes hands, only if you're on HMRC's Cash Accounting Scheme.
                </p>
                <p v-else class="subdued Hint">
                  Cash: report {{ profile.tax.short }} when money changes hands (most small businesses). Accrual: report it when you invoice or are billed.
                </p>
              </div>
              <Select
                v-model="form.taxPeriod"
                :label="profile.tax.report === 'bas' ? 'BAS reporting' : 'Filing frequency'"
                :options="frequencyOptions"
                :show-description="frequencyOptions.some((o) => o.description)"
                :help-text="periodHint"
              />
              <Select
                v-if="profile.tax.report === 'bas' && form.taxPeriod === 'quarterly'"
                v-model="form.basLodgment"
                label="How you lodge your BAS"
                :options="BAS_LODGMENT_OPTIONS"
                show-description
                help-text="Sets the quarterly BAS and PAYG instalment due dates used on your reminders."
              />
              <Select
                v-if="profile.tax.report === 'nz-gst' && form.taxPeriod === 'two-monthly'"
                v-model="form.gstCycle"
                label="Two-monthly periods end in"
                :options="NZ_GST_CYCLE_OPTIONS"
                help-text="Matches the odd or even cycle IRD assigned to your GST registration."
              />
              <Select
                v-if="books.country === 'GB' && form.taxPeriod === 'quarterly'"
                v-model="form.vatQuarters"
                label="Your VAT quarters end in"
                :options="VAT_QUARTERS"
                help-text="HMRC sets these. They're on your VAT registration certificate and in your VAT online account."
              />
              <ToggleSwitch v-model="form.pricesIncludeTax" :label="`Invoice prices include ${profile.tax.short} by default`" />
              <template v-if="caProv">
                <ToggleSwitch
                  v-model="form.provTaxEnabled"
                  :label="`Track ${caProv.name} (${caProv.ratePpm / 10_000}%) alongside GST`"
                  :help-text="caProv.claimable ? `Charges ${caProv.name} on sales in ${caProv.province} and claims ${caProv.name} input tax refunds on purchases (${caProv.agency}).` : `Charges ${caProv.name} on sales in ${caProv.province} and tracks it in a separate ${caProv.name} liability account (${caProv.agency}). ${caProv.name} paid on purchases stays in expense cost.`"
                />
                <TextField
                  v-if="form.provTaxEnabled"
                  v-model="form.provTaxId"
                  :label="`${caProv.name} registration number`"
                  :placeholder="caProv.name === 'QST' ? '1234567890 TQ 0001' : 'PST-1234-5678'"
                  help-text="Optional provincial tax account number."
                />
              </template>
              <template v-if="books.country === 'CA'">
                <ToggleSwitch
                  v-model="form.caQuickMethod"
                  label="Use the CRA Quick Method of accounting"
                  help-text="Remits a flat percentage of GST/HST-included sales instead of claiming most input tax credits, with the 1% credit on the first $30,000."
                />
                <TextField
                  v-if="form.caQuickMethod"
                  v-model="form.caQuickRate"
                  label="Quick Method remittance rate"
                  suffix="%"
                  inputmode="decimal"
                  help-text="e.g. 8.8% for services in Ontario, 3.6% in 5% GST provinces (check CRA guide RC4058)."
                />
              </template>
            </template>
            <ToggleSwitch
              v-if="books.country === 'GB'"
              v-model="form.ukMtdItsa"
              label="Making Tax Digital for Income Tax (quarterly updates)"
              help-text="Adds quarterly MTD ITSA reminders (7 Aug, 7 Nov, 7 Feb, 7 May) to the dashboard (mandatory from April 2026 over £50k, April 2027 over £30k)."
            />
          </FormLayout>
        </CardSection>
      </Card>

      <SalesTaxRates v-if="books.country === 'US' && books.taxEnabled" />

      <Card title="Invoices">
        <CardSection>
          <FormLayout>
            <FormLayoutGroup>
              <TextField v-model="form.invoicePrefix" label="Number prefix" placeholder="INV- or INV-{FY}-" />
              <TextField v-model="form.invoiceNext" label="Next number" type="number" />
              <TextField v-model="form.paymentTermsDays" label="Payment terms" type="number" suffix="days" />
            </FormLayoutGroup>
            <p class="subdued Hint">
              The next invoice will be {{ nextInvoicePreview }}. You can use {YYYY}, {YY} or {FY} in any prefix (for example INV-{FY}-).
            </p>
            <ToggleSwitch
              v-model="form.resetNumberingYearly"
              label="Restart numbering at 1 each financial year"
              :help-text="form.resetNumberingYearly && !prefixHasYear
                ? 'Add {FY} or {YYYY} to your prefix so numbers stay unique from one year to the next.'
                : 'Starts each new financial year at 0001 when the prefix includes {FY} or {YYYY}.'"
            />
            <FormLayoutGroup>
              <TextField v-model="form.quotePrefix" label="Quote prefix" placeholder="QU-" />
              <TextField v-model="form.creditPrefix" label="Credit note prefix" placeholder="CN-" />
              <TextField v-model="form.billPrefix" label="Bill prefix" placeholder="BILL-" />
            </FormLayoutGroup>
          </FormLayout>
        </CardSection>
      </Card>

      <Card title="Lock date">
        <CardSection>
          <p class="Hint Top">
            <template v-if="books.lockDate">
              Transactions and invoices on or before <strong>{{ formatDay(books.lockDate) }}</strong> can't be changed.
              Lodging a tax return moves this forward automatically.
            </template>
            <template v-else>Nothing is locked. Lodging a tax return locks its period, or you can set a date yourself.</template>
          </p>
          <div class="Buttons Bottom">
            <DatePicker v-model="newLock" type="date" model-format="YYYY-MM-DD" placeholder="Lock up to…" />
            <Button :disabled="!newLock" @click="setLock(newLock ?? null)">Set lock</Button>
            <Button v-if="books.lockDate" type="plain" @click="setLock(null)">Remove lock</Button>
          </div>
        </CardSection>
      </Card>

      <Card title="Appearance">
        <CardSection>
          <div class="Row">
            <span>Theme</span>
            <ThemeSwitch />
          </div>
          <p class="subdued Hint">Theme, density and size apply to all your books. Change them all in App settings.</p>
          <div class="Buttons">
            <Button icon="mdi:tune-variant" @click="appSettingsPanel.visible = true">App settings…</Button>
          </div>
        </CardSection>
      </Card>

      <Card title="Books file">
        <CardSection>
          <p class="subdued Label">{{ books.internal ? 'Stored internally' : 'Stored in your folder' }}</p>
          <p class="Path">{{ books.path }}</p>
          <div class="Buttons">
            <Button icon="mdi:folder-search-outline" @click="reveal">Show in Finder</Button>
            <Button icon="mdi:content-save-move-outline" @click="backupBooks()">Back up now</Button>
          </div>
        </CardSection>
        <CardSection>
          <Select v-model="backupEvery" label="Back up to a folder" :options="BACKUP_OPTIONS" help-text="Checked when you open these books. Each backup is a dated copy, and old ones aren't removed." />
          <p v-if="backupPlan.folder" class="Path">{{ backupPlan.folder }}</p>
          <div class="Buttons">
            <Button icon="mdi:folder-outline" @click="chooseBackupFolder">{{ backupPlan.folder ? 'Change folder…' : 'Choose folder…' }}</Button>
          </div>
        </CardSection>
        <CardSection>
          <div class="Buttons">
            <Button type="plain" icon="mdi:logout" @click="closeBooks">Close books</Button>
          </div>
        </CardSection>
      </Card>

      <!-- Last in the page: sticky only holds to the bottom until its own place has scrolled past. -->
      <div v-if="changed" class="SaveBar">
        <span class="subdued">You have unsaved changes</span>
        <Button type="plain" @click="form = fromBooks(books)">Discard</Button>
        <Button type="primary" :loading="saving" @click="save">Save changes</Button>
      </div>
    </div>
  </Page>
</template>

<style scoped>
.Logo {
  display: flex;
  align-items: center;
  gap: 8px;
}

.Logo__tile {
  width: 40px;
  height: 40px;
  border-radius: 10px;
  background: #fff;
  box-shadow: 0 0 0 1px var(--octans-border);
  display: grid;
  place-items: center;
  overflow: hidden;
  font-size: 20px;
}

.Logo__tile img {
  width: 100%;
  height: 100%;
  object-fit: contain;
}

.Help {
  font-size: 12px;
  margin: 6px 0 0;
}

.Flush {
  margin: 0;
}

.Swatches {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.Swatch {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  border: 2px solid var(--octans-surface);
  box-shadow: 0 0 0 1px var(--octans-border);
  cursor: pointer;
  padding: 0;
  position: relative;
  overflow: hidden;
}

.Swatch--on {
  box-shadow: 0 0 0 2px var(--octans-text);
}

/* Diagonal line: no colour. */
.Swatch--none {
  background: linear-gradient(135deg, transparent 45%, var(--octans-text-subdued) 45% 55%, transparent 55%), var(--octans-surface);
}

.Swatch--custom {
  background: conic-gradient(#e11d48, #f59e0b, #22c55e, #06b6d4, #6366f1, #e11d48);
}

.Swatch--custom input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
}

.Stack {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.SaveBar {
  position: sticky;
  bottom: 12px;
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  padding: 10px 12px 10px 16px;
  border-radius: 12px;
  background: var(--octans-surface-raised, var(--octans-surface));
  border: 1px solid var(--octans-border);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
  z-index: 2;
}

.SaveBar > :first-child {
  margin-right: auto;
}

.Top {
  margin-top: 0;
}

.Bottom {
  align-items: center;
}

.Row {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}

.Hint {
  margin: 8px 0 0;
  font-size: 13px;
}

.Label {
  margin: 0 0 4px;
  font-size: 13px;
}

.Path {
  margin: 0 0 12px;
  font-family: var(--octans-font-mono);
  font-size: 12px;
  overflow-wrap: anywhere;
}

.Buttons {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
</style>
