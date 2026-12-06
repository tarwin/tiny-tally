<script setup lang="ts">
// The printable invoice. It's paper, so it uses fixed paper colours (white,
// near-black ink) on purpose instead of theme tokens: it must look the same
// in dark mode and when printed.
import { computed } from 'vue';
import type { Books, DocType, InvoiceLine, InvoiceStatus, InvoiceTemplate, Sender } from '../lib/api';
import { formatDay } from '../lib/dates';
import { formatMoney } from '../lib/money';
import { effectiveProfile, lineRateText, localeFor, taxHeadsFor } from '../shared/countries';
import { foreignBalance, fxRateText } from '../shared/currency';
import { EXPORT_PLACE, exportEndorsement, gstSplit, gstinState, inStateName } from '../shared/india';
import { REVERSE_CHARGE_NOTICE } from '../shared/vat';
import { TAX_CODE_MAP, taxCodeLabel } from '../shared/tax';
import { fillPlaceholders, fromLines, labelDefault, normaliseLayout, priceLabel, type FromLine, type LabelKey, type ShowKey, type TemplateSection } from '../shared/templateLayout';

export interface InvoiceDocData {
  docType?: DocType;
  sourceNumber?: string | null;
  credited?: number;
  number: string;
  issueDate: string;
  dueDate: string;
  reference?: string | null;
  notes?: string | null;
  contactName: string;
  contactEmail?: string | null;
  contactAddress?: string | null;
  pricesIncludeTax: boolean;
  lines: (InvoiceLine & { net: number; tax: number })[];
  net: number;
  tax: number;
  total: number;
  paid?: number;
  balance?: number;
  status?: InvoiceStatus;
  /** Set when it's in a foreign currency: prices are in it, net, tax and total in the books'. */
  currency?: string | null;
  fxRateMicro?: number | null;
  fcNet?: number | null;
  fcTax?: number | null;
  fcTotal?: number | null;
  /** India. */
  placeOfSupply?: string | null;
  reverseCharge?: boolean;
  exportMode?: 'lut' | 'igst' | null;
  taxRatePpm?: number | null;
  contactTin?: string | null;
  contactState?: string | null;
  contactCountry?: string | null;
}

const props = defineProps<{
  invoice: InvoiceDocData;
  books: Books;
  /** The trading name it's from. */
  sender: Sender | null;
  template: Pick<InvoiceTemplate, 'style' | 'accent' | 'logo' | 'title' | 'footer' | 'showTaxColumn'> & {
    layout?: InvoiceTemplate['layout'];
  } | null;
  /** In the template designer: parts name the field that sets them, and empty details show where they'd go. */
  editing?: boolean;
}>();

const edit = (field: string) => (props.editing ? field : undefined);

const t = computed(
  () =>
    props.template ?? {
      style: 'classic' as const,
      accent: '#2f6fde',
      logo: null,
      title: effectiveProfile(props.books).invoiceTitle(props.books.taxEnabled),
      footer: null,
      showTaxColumn: true,
    },
);

const foreign = computed(() => (props.invoice.currency && props.invoice.fcTotal != null ? props.invoice.currency : null));
const currency = computed(() => foreign.value ?? props.books.currency);
/** In the document's currency: a books amount, at the invoice's own rate. */
const docValue = (v: number) => (foreign.value && props.invoice.total ? Math.round((v * props.invoice.fcTotal!) / props.invoice.total) : v);
const shown = computed(() => (foreign.value
  ? { net: props.invoice.fcNet ?? 0, tax: props.invoice.fcTax ?? 0, total: props.invoice.fcTotal! }
  : { net: props.invoice.net, tax: props.invoice.tax, total: props.invoice.total }));
const equivalent = computed(() => (foreign.value
  ? `Equivalent to ${formatMoney(props.invoice.total, props.books.currency, props.books.documentCurrencyDisplay)} at 1 ${foreign.value} = ${fxRateText(props.invoice.fxRateMicro ?? 0)} ${props.books.currency}`
  : ''));
const profile = computed(() => effectiveProfile(props.books));
const tax = computed(() => (props.books.taxEnabled ? profile.value.tax : null));
const taxOn = computed(() => !!tax.value);
const type = computed(() => props.invoice.docType ?? 'invoice');
const customerTaxIdLabel = computed(() => (props.invoice.contactCountry ? 'VAT / Tax ID' : profile.value.contactTaxId?.label ?? 'Tax ID'));
const showCustomerTaxId = computed(() =>
  !!props.invoice.contactTin && !!profile.value.contactTaxId?.showOnInvoice && type.value !== 'quote' && (taxOn.value || profile.value.code === 'OTHER'),
);
// An Australian GST credit note is an "adjustment note" to the ATO; customers know it as a credit note.
const title = computed(() => {
  if (type.value === 'quote') return 'Quote';
  if (type.value === 'credit') return tax.value?.adjustmentNote ? 'Adjustment Note' : 'Credit Note';
  const registered = profile.value.invoiceTitle(true);
  return taxOn.value ? t.value.title || registered : t.value.title === registered ? profile.value.invoiceTitle(false) : t.value.title;
});
const layout = computed(() => normaliseLayout(props.template?.layout));
const show = computed(() => ({ ...layout.value.show, taxId: layout.value.show.taxId || taxOn.value }));
const taxIdLabel = computed(() => profile.value.taxId.label);
const showTax = computed(() => taxOn.value && t.value.showTaxColumn);
const from = computed(() => props.sender ?? { name: props.books.name, personName: null, postnominals: null, address: null, email: null, phone: null, website: null, paymentDetails: null, logo: null });
// A template's own logo wins; otherwise the trading name's.
const logo = computed(() => t.value.logo || from.value.logo);

/** Which "show" switch hides each of your details. */
const SHOWN_BY: Record<string, ShowKey> = {
  'from.personName': 'fromPerson',
  'from.postnominals': 'fromPerson',
  'from.address': 'fromAddress',
  'from.phone': 'fromContact',
  'from.email': 'fromContact',
  'from.website': 'fromContact',
  'from.taxId': 'taxId',
};
/** Your details at the top, line by line, as the template lays them out. */
const fromBlock = computed(() => {
  const f = from.value;
  const s = show.value;
  const on = (key: ShowKey, v: string | null | undefined) => (s[key] ? v ?? '' : '');
  const lines = fromLines(
    layout.value.from,
    {
      business: f.name,
      name: on('fromPerson', f.personName),
      postnominals: on('fromPerson', f.postnominals),
      address: on('fromAddress', f.address),
      phone: on('fromContact', f.phone),
      email: on('fromContact', f.email),
      website: on('fromContact', f.website),
      tax_id: s.taxId && props.books.taxId ? `${taxIdLabel.value} ${props.books.taxId}` : '',
    },
    { taxIdRequired: s.taxId && (!!props.books.taxId || (!!props.editing && taxOn.value)), editing: !!props.editing },
  );
  // While editing, an empty detail shows where it would go, unless the template hides it.
  return lines.filter((l) => !l.empty || !l.field || !SHOWN_BY[l.field] || s[SHOWN_BY[l.field]]);
});
const fromClass = (l: FromLine, i: number) => [
  i === 0 ? 'Doc__fromName' : l.field === 'from.taxId' ? 'Doc__taxId' : ['from.phone', 'from.email', 'from.website'].includes(l.field ?? '') ? 'Doc__muted' : '',
  { Doc__ghost: l.empty },
];
const ghostFor = (l: FromLine) => (l.field === 'from.taxId' ? `Your ${taxIdLabel.value}` : l.ghost);
const docLocale = computed(() => props.books.documentLocale || localeFor(props.books.country));
const money = (v: number) => formatMoney(v, currency.value, props.books.documentCurrencyDisplay, docLocale.value);
const docDay = (iso: string) => formatDay(iso, props.books.dateFormat, props.books.documentLocale || undefined);

/** Wording that only makes sense on invoices keeps its quote/credit-note form there. */
const PER_TYPE: Partial<Record<LabelKey, Partial<Record<DocType, string>>>> = {
  invoiceNo: { quote: 'Quote no.', credit: 'Credit note no.' },
  issued: { credit: 'Date' },
  billTo: { quote: 'Prepared for', credit: 'Credit to' },
  total: { credit: 'Total credit' },
};
function label(key: LabelKey) {
  const special = PER_TYPE[key]?.[type.value];
  if (special) return special;
  const own = layout.value.labels[key];
  if (own) return own;
  if (key === 'price') return priceLabel(tax.value, props.invoice.pricesIncludeTax);
  // A VAT invoice has to show the time of supply. It's the issue date unless they differ.
  if (key === 'issued' && taxOn.value && props.books.country === 'GB' && type.value === 'invoice') return 'Date and tax point';
  return labelDefault(key, tax.value);
}

const amountDue = computed(() => {
  const balance = props.invoice.balance ?? props.invoice.total - (props.invoice.paid ?? 0);
  return foreign.value ? foreignBalance({ total: props.invoice.total, fcTotal: props.invoice.fcTotal!, balance }) : balance;
});

// India's Rule 46: state codes, place of supply, tax by head, and the export endorsement.
const india = computed(() => props.books.country === 'IN' && taxOn.value && type.value !== 'quote');
const stateLine = (code: string | null | undefined) => (inStateName(code) ? `${inStateName(code)} (${code})` : '');
const homeState = computed(() => props.books.homeState || gstinState(props.books.taxId));
const isExport = computed(() => props.invoice.placeOfSupply === EXPORT_PLACE);
const placeLine = computed(() => (isExport.value ? 'Outside India' : stateLine(props.invoice.placeOfSupply)));
/** A line's GST rate: older lines take the document's. */
const lineRate = (l: { taxRatePpm?: number | null }) => l.taxRatePpm ?? props.invoice.taxRatePpm ?? props.books.taxRatePpm;
/** Each line has its own rate here, so it's printed beside the line and the tax splits by rate in the totals. */
const lineRated = computed(() => !!tax.value?.lineRates && type.value !== 'quote');
const taxHeads = computed(() => {
  const multi = props.invoice.lines.flatMap((l) => l.lineTaxes ?? []);
  if (multi.length) {
    const byKey = new Map<string, { label: string; value: number }>();
    for (const c of multi) {
      if (!c.taxAmount) continue;
      const pct = c.ratePpm / 10_000;
      const key = `${c.agency}|${c.name}|${c.ratePpm}`;
      const cur = byKey.get(key) ?? { label: `${c.name} @ ${pct}%`, value: 0 };
      cur.value += c.taxAmount;
      byKey.set(key, cur);
    }
    return [...byKey.values()];
  }
  return taxHeadsFor(
    props.books.country,
    props.invoice.lines.map((l) => ({ ratePpm: lineRate(l), tax: foreign.value ? l.fcTax ?? 0 : l.tax })),
    gstSplit(props.invoice.placeOfSupply, homeState.value),
  );
});
/** HMRC wants the VAT total in sterling, on any invoice in another currency. */
const taxInBooks = computed(() => (foreign.value && props.books.country === 'GB' && props.invoice.tax
  ? `VAT ${formatMoney(props.invoice.tax, props.books.currency, props.books.documentCurrencyDisplay)}`
  : ''));
const endorsement = computed(() => {
  if (india.value && isExport.value && type.value === 'invoice') return exportEndorsement(props.invoice.exportMode ?? 'lut');
  if (!india.value && type.value === 'invoice' && props.invoice.lines.some((l) => l.taxCode === 'RCS')) return REVERSE_CHARGE_NOTICE;
  return '';
});
const countryName = computed(() => {
  const c = props.invoice.contactCountry;
  if (!c) return '';
  try {
    return new Intl.DisplayNames(['en'], { type: 'region' }).of(c) ?? c;
  } catch {
    return c;
  }
});
const fill = (text: string | null | undefined) =>
  fillPlaceholders(text ?? '', {
    customer: props.invoice.contactName,
    number: props.invoice.number,
    issue_date: docDay(props.invoice.issueDate),
    due_date: docDay(props.invoice.dueDate),
    total: money(shown.value.total),
    amount_due: money(amountDue.value),
    business: from.value.name,
  }).trim();

/** Whether a section has anything to show on this document. */
function hasContent(key: TemplateSection['key']) {
  switch (key) {
    case 'intro':
      return !!fill(layout.value.intro);
    case 'notes':
      return !!props.invoice.notes;
    case 'payment':
      return type.value === 'invoice' && !!paymentText.value;
    case 'footer':
      return !!fill(t.value.footer);
    default:
      return true;
  }
}
const paymentText = computed(() => fill(from.value.paymentDetails) || (props.editing ? 'Your payment details' : ''));
const body = computed(() => layout.value.sections.filter((s) => !s.bottom && hasContent(s.key)));
const foot = computed(() => layout.value.sections.filter((s) => s.bottom && hasContent(s.key)));
const sectionClass = (s: TemplateSection) => [`Doc__sec--${s.align}`, `Doc__sec--${s.size}`];

function qty(milli: number) {
  const v = milli / 1000;
  return Number.isInteger(v) ? String(v) : v.toFixed(3).replace(/0+$/, '');
}

/** Line amounts are shown on the same basis the prices were entered. */
function lineAmount(l: { net: number; tax: number; fcNet?: number | null; fcTax?: number | null }) {
  const [net, tax] = foreign.value ? [l.fcNet ?? 0, l.fcTax ?? 0] : [l.net, l.tax];
  return props.invoice.pricesIncludeTax ? net + tax : net;
}

const stamp = computed(() => {
  const s = props.invoice.status;
  if (type.value === 'quote') return s === 'accepted' ? 'Accepted' : s === 'void' ? 'Declined' : null;
  if (type.value === 'credit') return s === 'void' ? 'Void' : null;
  return s === 'paid' ? 'Paid' : s === 'void' ? 'Void' : null;
});
</script>

<template>
  <article
    class="Doc"
    :class="[`Doc--${t.style}`, { 'Doc--headFirst': layout.sections[0]?.key === 'header' }]"
    :style="{ '--accent': t.accent }"
  >
    <div v-if="stamp" class="Doc__stamp" :class="`Doc__stamp--${invoice.status}`">{{ stamp }}</div>

    <template v-for="s in body" :key="s.key">
      <header v-if="s.key === 'header'" class="Doc__head" :class="sectionClass(s)" :data-edit="edit('section.header')">
        <div class="Doc__from">
          <img v-if="logo" :src="logo" alt="" class="Doc__logo" :data-edit="edit('logo')" />
          <div v-for="(l, i) in fromBlock" :key="i" class="Doc__pre" :class="fromClass(l, i)" :data-edit="edit(l.field ?? 'fromLayout')">
            <template v-if="l.empty">{{ ghostFor(l) }}</template>
            <template v-else><component :is="p.bold ? 'strong' : 'span'" v-for="(p, j) in l.parts" :key="j">{{ p.text }}</component></template>
          </div>
          <div v-if="india && stateLine(homeState)" class="Doc__taxId">State: {{ stateLine(homeState) }}</div>
          <div v-if="books.country === 'CA' && books.provTaxEnabled && books.provTaxId && taxOn" class="Doc__taxId">{{ books.homeState === 'QC' ? 'QST' : books.homeState === 'MB' ? 'RST' : 'PST' }} {{ books.provTaxId }}</div>
        </div>
        <div class="Doc__titleBlock">
          <h1 class="Doc__title" :data-edit="edit('title')">{{ title }}</h1>
          <dl class="Doc__meta">
            <div :data-edit="edit('label.invoiceNo')"><dt>{{ label('invoiceNo') }}</dt><dd>{{ invoice.number }}</dd></div>
            <div :data-edit="edit('label.issued')"><dt>{{ label('issued') }}</dt><dd>{{ docDay(invoice.issueDate) }}</dd></div>
            <div v-if="type === 'quote'"><dt>Valid until</dt><dd>{{ docDay(invoice.dueDate) }}</dd></div>
            <div v-else-if="type === 'invoice' && show.dueDate" :data-edit="edit('label.due')"><dt>{{ label('due') }}</dt><dd>{{ docDay(invoice.dueDate) }}</dd></div>
            <div v-if="type === 'credit' && invoice.sourceNumber"><dt>For invoice</dt><dd>{{ invoice.sourceNumber }}</dd></div>
            <div v-if="invoice.reference && show.reference" :data-edit="edit('label.reference')"><dt>{{ label('reference') }}</dt><dd>{{ invoice.reference }}</dd></div>
            <div v-if="india && placeLine"><dt>Place of supply</dt><dd>{{ placeLine }}</dd></div>
            <div v-if="india"><dt>Reverse charge</dt><dd>{{ invoice.reverseCharge ? 'Yes' : 'No' }}</dd></div>
          </dl>
        </div>
      </header>

      <section v-else-if="s.key === 'to'" class="Doc__to" :class="sectionClass(s)" :data-edit="edit('section.to')">
        <div class="Doc__label" :data-edit="edit('label.billTo')">{{ label('billTo') }}</div>
        <div class="Doc__toName">{{ invoice.contactName }}</div>
        <div v-if="invoice.contactAddress && show.customerAddress" class="Doc__pre" :data-edit="edit('show.customerAddress')">{{ invoice.contactAddress }}</div>
        <div v-if="countryName">{{ countryName }}</div>
        <div v-if="showCustomerTaxId">{{ customerTaxIdLabel }} {{ invoice.contactTin }}</div>
        <div v-if="india && !countryName && stateLine(invoice.contactState)">State: {{ stateLine(invoice.contactState) }}</div>
        <div v-if="invoice.contactEmail && show.customerEmail" class="Doc__muted" :data-edit="edit('show.customerEmail')">{{ invoice.contactEmail }}</div>
      </section>

      <section v-else-if="s.key === 'intro'" class="Doc__intro Doc__pre" :class="sectionClass(s)" :data-edit="edit('intro')">{{ fill(layout.intro) }}</section>

      <div v-else-if="s.key === 'lines'" :class="sectionClass(s)" :data-edit="edit('section.lines')">
        <table class="Doc__table">
          <thead>
            <tr>
              <th class="Doc__desc" :data-edit="edit('label.description')">{{ label('description') }}</th>
              <template v-if="show.qtyPrice">
                <th class="num" :data-edit="edit('label.qty')">{{ label('qty') }}</th>
                <th class="num" :data-edit="edit('label.price')">{{ label('price') }}</th>
              </template>
              <th v-if="showTax" class="num" :data-edit="edit('label.gst')">{{ label('gst') }}</th>
              <th class="num" :data-edit="edit('label.amount')">{{ label('amount') }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(l, i) in invoice.lines" :key="i">
              <td class="Doc__desc">
                {{ l.description || '—' }}
                <span v-if="taxOn && l.taxCode && l.taxCode !== tax?.defaultCode.sales" class="Doc__code">{{ taxCodeLabel(tax, l.taxCode) }}</span>
                <span v-if="india && l.hsn" class="Doc__code">HSN/SAC {{ l.hsn }}</span>
                <span v-if="lineRated && l.taxCode && TAX_CODE_MAP[l.taxCode].taxable" class="Doc__code">{{ lineRateText(books.country, lineRate(l)) }}</span>
              </td>
              <template v-if="show.qtyPrice">
                <td class="num">{{ qty(l.qtyMilli) }}</td>
                <td class="num">{{ money(l.unitPrice) }}</td>
              </template>
              <td v-if="showTax" class="num">{{ money(foreign ? l.fcTax ?? 0 : l.tax) }}</td>
              <td class="num">{{ money(lineAmount(l)) }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <section v-else-if="s.key === 'totals'" class="Doc__totals" :class="sectionClass(s)" :data-edit="edit('section.totals')">
        <dl>
          <template v-if="taxOn">
            <div :data-edit="india ? undefined : edit('label.subtotal')"><dt>{{ india ? 'Taxable value' : label('subtotal') }}</dt><dd>{{ money(shown.net) }}</dd></div>
            <template v-if="lineRated">
              <div v-for="h in shown.tax ? taxHeads : []" :key="h.label"><dt>{{ h.label }}</dt><dd>{{ money(h.value) }}</dd></div>
            </template>
            <div v-else :data-edit="edit('label.gstTotal')"><dt>{{ label('gstTotal') }}</dt><dd>{{ money(shown.tax) }}</dd></div>
          </template>
          <div class="Doc__grand" :data-edit="edit('label.total')">
            <dt>{{ label('total') }}{{ tax?.spellOut ? ` (inc. ${tax.short})` : '' }}</dt><dd>{{ money(shown.total) }}</dd>
          </div>
          <template v-if="type === 'invoice' && (invoice.paid || invoice.credited)">
            <div v-if="invoice.credited"><dt>{{ label('credited') }}</dt><dd>−{{ money(docValue(invoice.credited)) }}</dd></div>
            <div v-if="invoice.paid"><dt>{{ label('paid') }}</dt><dd>−{{ money(docValue(invoice.paid)) }}</dd></div>
            <div class="Doc__due"><dt>{{ label('amountDue') }}</dt><dd>{{ money(amountDue) }}</dd></div>
          </template>
        </dl>
      </section>

      <section v-if="s.key === 'totals' && (equivalent || endorsement)" class="Doc__legal">
        <p v-if="equivalent" class="Doc__muted">{{ equivalent }}<template v-if="taxInBooks">, including {{ taxInBooks }}</template></p>
        <p v-if="endorsement">{{ endorsement }}</p>
        <p v-if="endorsement && invoice.exportMode !== 'igst' && books.lutNumber" class="Doc__muted">Letter of Undertaking {{ books.lutNumber }}</p>
      </section>

      <section v-else-if="s.key === 'notes'" class="Doc__notes Doc__pre" :class="sectionClass(s)" :data-edit="edit('section.notes')">{{ invoice.notes }}</section>

      <section v-else-if="s.key === 'payment'" class="Doc__pay" :class="sectionClass(s)" :data-edit="edit('section.payment')">
        <div class="Doc__label" :data-edit="edit('label.payment')">{{ label('payment') }}</div>
        <div class="Doc__pre" :class="{ Doc__ghost: !fill(from.paymentDetails) }" :data-edit="edit('from.paymentDetails')">{{ paymentText }}</div>
      </section>

      <section v-else-if="s.key === 'footer'" class="Doc__footer Doc__pre" :class="sectionClass(s)" :data-edit="edit('footer')">{{ fill(t.footer) }}</section>
    </template>

    <footer v-if="foot.length" class="Doc__foot">
      <template v-for="s in foot" :key="s.key">
        <div v-if="s.key === 'payment'" class="Doc__pay" :class="sectionClass(s)" :data-edit="edit('section.payment')">
          <div class="Doc__label" :data-edit="edit('label.payment')">{{ label('payment') }}</div>
          <div class="Doc__pre" :class="{ Doc__ghost: !fill(from.paymentDetails) }" :data-edit="edit('from.paymentDetails')">{{ paymentText }}</div>
        </div>
        <div v-else-if="s.key === 'footer'" class="Doc__footer Doc__pre" :class="sectionClass(s)" :data-edit="edit('footer')">{{ fill(t.footer) }}</div>
        <div v-else-if="s.key === 'intro'" class="Doc__intro Doc__pre" :class="sectionClass(s)" :data-edit="edit('intro')">{{ fill(layout.intro) }}</div>
        <div v-else-if="s.key === 'notes'" class="Doc__notes Doc__pre" :class="sectionClass(s)" :data-edit="edit('section.notes')">{{ invoice.notes }}</div>
        <div v-else-if="s.key === 'to'" class="Doc__to" :class="sectionClass(s)" :data-edit="edit('section.to')">
          <div class="Doc__label" :data-edit="edit('label.billTo')">{{ label('billTo') }}</div>
          <div class="Doc__toName">{{ invoice.contactName }}</div>
          <div v-if="invoice.contactAddress && show.customerAddress" class="Doc__pre" :data-edit="edit('show.customerAddress')">{{ invoice.contactAddress }}</div>
        </div>
      </template>
    </footer>
  </article>
</template>

<style scoped>
.Doc {
  --ink: #1d1f24;
  --muted: #6b6f78;
  --rule: #e3e5e9;
  position: relative;
  box-sizing: border-box;
  width: var(--tt-paper-width, 210mm);
  min-height: var(--tt-paper-height, 297mm);
  padding: 18mm 16mm;
  background: #fff;
  color: var(--ink);
  font: 13px/1.45 -apple-system, 'Helvetica Neue', 'Segoe UI', Roboto, Arial, sans-serif;
  display: flex;
  flex-direction: column;
  gap: 10mm;
}

.Doc * {
  box-sizing: border-box;
}

.Doc__head {
  display: flex;
  justify-content: space-between;
  gap: 12mm;
}

.Doc__legal {
  font-size: 11px;
  text-align: right;
}

.Doc__legal p {
  margin: 0 0 1mm;
}

.Doc__logo {
  max-height: 22mm;
  max-width: 60mm;
  object-fit: contain;
  display: block;
  margin-bottom: 4mm;
}

.Doc__fromName {
  font-size: 17px;
  font-weight: 700;
}

.Doc__taxId {
  font-weight: 600;
  margin: 1mm 0;
}

.Doc__pre {
  white-space: pre-line;
}

.Doc__muted {
  color: var(--muted);
}

/* Only in the template designer: where a detail you haven't filled in would go. */
.Doc__ghost {
  color: #9aa0a8;
  font-style: italic;
  font-weight: 400;
}

.Doc__titleBlock {
  text-align: right;
}

.Doc__title {
  margin: 0 0 4mm;
  font-size: 26px;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--accent);
}

.Doc__meta {
  margin: 0;
  display: grid;
  gap: 1mm;
}

.Doc__meta div {
  display: flex;
  justify-content: flex-end;
  gap: 4mm;
}

.Doc__meta dt {
  color: var(--muted);
}

.Doc__meta dd {
  margin: 0;
  min-width: 30mm;
  font-weight: 600;
}

.Doc__label {
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--muted);
  margin-bottom: 1.5mm;
}

.Doc__toName {
  font-weight: 700;
  font-size: 15px;
}

.Doc__table {
  width: 100%;
  border-collapse: collapse;
}

.Doc__table th {
  text-align: left;
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--muted);
  padding: 2.5mm 2mm;
  border-bottom: 2px solid var(--ink);
}

.Doc__table td {
  padding: 3mm 2mm;
  border-bottom: 1px solid var(--rule);
  vertical-align: top;
}

.Doc__table .num {
  text-align: right;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.Doc__desc {
  width: 55%;
}

.Doc__code {
  display: inline-block;
  margin-left: 2mm;
  padding: 0 1.5mm;
  font-size: 10px;
  border: 1px solid var(--rule);
  border-radius: 3px;
  color: var(--muted);
}

.Doc__totals {
  display: flex;
  justify-content: flex-end;
}

.Doc__totals dl {
  margin: 0;
  min-width: 75mm;
  display: grid;
  gap: 1.5mm;
}

.Doc__totals div {
  display: flex;
  justify-content: space-between;
  gap: 6mm;
}

.Doc__totals dt {
  color: var(--muted);
}

.Doc__totals dd {
  margin: 0;
  font-variant-numeric: tabular-nums;
}

.Doc__grand {
  border-top: 2px solid var(--ink);
  padding-top: 2mm;
  font-size: 16px;
  font-weight: 700;
}

.Doc__grand dt {
  color: var(--ink) !important;
}

.Doc__due {
  font-weight: 700;
  color: var(--accent);
}

.Doc__notes {
  padding: 4mm;
  background: #f6f7f9;
  border-radius: 2mm;
}

.Doc__foot {
  margin-top: auto;
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 10mm;
  padding-top: 6mm;
  border-top: 1px solid var(--rule);
}

.Doc__footer {
  color: var(--muted);
}

.Doc__foot > * {
  flex: 1 1 0;
  min-width: 0;
}

/* ---- per-section alignment and size ---- */
.Doc__sec--center {
  text-align: center;
}

.Doc__sec--right {
  text-align: right;
}

.Doc__sec--small {
  zoom: 0.88;
}

.Doc__sec--large {
  zoom: 1.15;
}

.Doc__head.Doc__sec--right {
  flex-direction: row-reverse;
}

.Doc__head.Doc__sec--right .Doc__titleBlock {
  text-align: left;
}

.Doc__head.Doc__sec--right .Doc__meta div {
  justify-content: flex-start;
}

.Doc__head.Doc__sec--right .Doc__logo {
  margin-left: auto;
}

.Doc__head.Doc__sec--center {
  flex-direction: column;
  align-items: center;
  gap: 6mm;
}

.Doc__head.Doc__sec--center .Doc__titleBlock {
  text-align: center;
}

.Doc__head.Doc__sec--center .Doc__meta div {
  justify-content: center;
}

.Doc__head.Doc__sec--center .Doc__logo {
  margin-inline: auto;
}

.Doc__totals.Doc__sec--left {
  justify-content: flex-start;
}

.Doc__totals.Doc__sec--center {
  justify-content: center;
}

.Doc__totals.Doc__sec--right,
.Doc__totals.Doc__sec--center {
  text-align: left;
}

.Doc__stamp {
  position: absolute;
  top: 70mm;
  right: 18mm;
  transform: rotate(-12deg);
  padding: 2mm 6mm;
  border: 3px solid;
  border-radius: 3mm;
  font-size: 28px;
  font-weight: 800;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  opacity: 0.55;
  pointer-events: none;
}

.Doc__stamp--paid {
  color: #15803d;
}

.Doc__stamp--void {
  color: #b91c1c;
}

/* ---- modern: accent band header ---- */
.Doc--modern.Doc--headFirst {
  padding-top: 0;
}

.Doc--modern .Doc__head {
  margin: 0 -16mm;
  padding: 14mm 16mm 10mm;
  background: var(--accent);
  color: #fff;
}

.Doc--modern .Doc__head .Doc__muted,
.Doc--modern .Doc__meta dt {
  color: rgba(255, 255, 255, 0.78);
}

.Doc--modern .Doc__title {
  color: #fff;
}

.Doc--modern .Doc__head .Doc__ghost {
  color: rgba(255, 255, 255, 0.7);
}

.Doc--modern .Doc__table th {
  border-bottom-color: var(--accent);
  color: var(--accent);
}

.Doc--modern .Doc__grand {
  border-top-color: var(--accent);
}

/* ---- minimal: light rules, lots of air ---- */
.Doc--minimal {
  padding: 24mm 22mm;
  gap: 14mm;
}

.Doc--minimal .Doc__title {
  font-weight: 300;
  font-size: 30px;
  color: var(--ink);
}

.Doc--minimal .Doc__fromName {
  font-weight: 600;
}

.Doc--minimal .Doc__table th {
  border-bottom: 1px solid var(--rule);
}

.Doc--minimal .Doc__grand {
  border-top: 1px solid var(--ink);
  font-weight: 600;
}

.Doc--minimal .Doc__notes {
  background: none;
  padding: 0;
  border-left: 2px solid var(--accent);
  padding-left: 4mm;
}
</style>
