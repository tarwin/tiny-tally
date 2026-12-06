<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  Badge,
  Banner,
  Button,
  Card,
  CardSection,
  ChoiceList,
  FormLayout,
  FormLayoutGroup,
  Heading,
  Modal,
  ModalSection,
  Select,
  TextField,
  ToggleSwitch,
  toast,
} from '@octans/ui';
import { api, errorMessage } from '../lib/api';
import { parseRate, ratePercent } from '../lib/money';
import { openBooksAt, pickAndOpenBooks, refreshSession } from '../lib/books';
import { today } from '../lib/dates';
import { joinYearStart, splitYearStart, YEAR_START_DAYS } from '../lib/periods';
import { COUNTRIES, COUNTRY_OPTIONS, COUNTRY_STAGE, STAGE_HELP, STAGE_LABEL, type Country } from '../shared/countries';
import { WORLD_CURRENCIES } from '../shared/currency';
import { CA_OTHER_TAX } from '../shared/canada';
import { CA_PROVINCE_OPTIONS } from '../lib/worldOptions';
import { MONTHS, session } from '../lib/session';
import ThemeSwitch from '../components/ThemeSwitch.vue';
import { appSettingsPanel } from '../lib/appSettings';
import splashSvg from '../assets/tiny-tally-splash.svg?raw';

// Inlined (not an <img>) so dark mode can lighten the navy lettering. The
// Illustrator class names are prefixed so they can't clash with anything else.
// The face (eyes and smile, on the calculator's white screen) keeps its navy;
// the hands, house and lettering lighten. The white holes in the letters and
// the house's windows take the page's colour, so they stay holes.
const splash = splashSvg
  .replace(/<\?xml[^>]*>/, '')
  .replace(/<!--[\s\S]*?-->/g, '')
  .replace(/\bst(\d)\b/g, 'tts$1')
  .replace(/class="tts4" d="M([\d.]+),([\d.]+)/g, (m, mx, my) => {
    const [x, y] = [Number(mx), Number(my)];
    const onScreen = x > 330 && x < 630 && y > 160 && y < 290;
    return onScreen ? m : m.replace('tts4', 'tts4 ttsLight');
  })
  .replace(/class="tts3" d="M([\d.]+),([\d.]+)/g, (m, mx, my) => {
    const [x, y] = [Number(mx), Number(my)];
    const hole = y > 500 || (x > 740 && x < 820 && y > 380 && y < 430);
    return hole ? m.replace('tts3', 'tts3 ttsHole') : m;
  });

const props = defineProps<{ notice?: string | null; noticePath?: string | null }>();

const name = ref('');
/** The first trading name; blank means trading under your own name. */
const tradingName = ref('');
// No default country: the webview's locale is often en-US even in
// Australia, and the country decides the tax rules.
const country = ref<Country | null>(null);
const countryError = ref<string | null>(null);
const profile = computed(() => (country.value ? COUNTRIES[country.value] : null));
const fiscalYearStart = ref('01-01');
const currency = ref('EUR');
const taxName = ref('VAT');
const taxClaimable = ref(true);
const taxEnabled = ref(true);
/** US, IN, or OTHER: the person's rate, as a percent. */
const taxRate = ref('');
const rateError = ref<string | null>(null);
const taxId = ref('');
/** Canada: the province, which sets the rate on purchases. */
const homeState = ref('');
const provinceError = ref<string | null>(null);
const demoing = ref(false);
type DemoCountry = Exclude<Country, 'OTHER'>;
/** Alphabetical by name, excluding Generic / Other. */
const DEMO_COUNTRIES = COUNTRY_OPTIONS
  .filter((c): c is (typeof COUNTRY_OPTIONS)[number] & { value: DemoCountry } => c.value !== 'OTHER')
  .sort((a, b) => a.label.localeCompare(b.label));
const pickingDemo = ref(false);
type Stage = keyof typeof STAGE_LABEL;
/** Beta and Custom in the calm colour, alpha in the one that asks for care. */
const stageStatus = (stage: Stage) => (stage === 'alpha' ? 'attention' : 'info');
const demoChoice = ref<DemoCountry | null>(null);

const currencyNames = new Intl.DisplayNames(['en'], { type: 'currency' });
const currencyOptions = WORLD_CURRENCIES.map((code) => ({
  value: code,
  label: `${code} · ${currencyNames.of(code) ?? code}`,
})).sort((a, b) => a.value.localeCompare(b.value));

watch(country, (c) => {
  if (c) fiscalYearStart.value = COUNTRIES[c].fiscalYearStart;
  // Most US sole traders sell services and don't collect sales tax; Other starts with tax off until configured.
  if (c) taxEnabled.value = c !== 'US' && c !== 'OTHER';
  if (c === 'OTHER') {
    currency.value = 'EUR';
    taxName.value = 'VAT';
    taxClaimable.value = true;
  }
  // Pre-fill India's standard 18% GST rate; US and Other have no national default.
  taxRate.value = c && COUNTRIES[c].tax?.rateEditable && COUNTRIES[c].tax!.defaultRatePpm
    ? ratePercent(COUNTRIES[c].tax!.defaultRatePpm)
    : '';
  rateError.value = null;
  countryError.value = null;
});
const fyMonth = computed({
  get: () => splitYearStart(fiscalYearStart.value).month,
  set: (m: number) => (fiscalYearStart.value = joinYearStart(m, splitYearStart(fiscalYearStart.value).day)),
});
const fyDay = computed({
  get: () => splitYearStart(fiscalYearStart.value).day,
  set: (d: number) => (fiscalYearStart.value = joinYearStart(splitYearStart(fiscalYearStart.value).month, d)),
});
const storage = ref<'internal' | 'folder'>('internal');
const folder = ref<string | null>(null);
const creating = ref(false);
const nameError = ref<string | null>(null);

const storageOptions = [
  {
    label: 'Store internally',
    value: 'internal',
    helpText: "Kept in Tiny Tally's own data folder. Simplest choice.",
  },
  {
    label: 'In a folder I choose',
    value: 'folder',
    helpText: 'Put it somewhere you back up, like Documents or a synced folder.',
  },
];

const monthOptions = MONTHS.map((m, i) => ({ label: m, value: i + 1 }));

const fileName = computed(() => {
  const safe = (tradingName.value.trim() || name.value).replace(/[^\p{L}\p{N} _.-]+/gu, '').trim().replace(/\s+/g, ' ');
  return (safe || 'Books') + '.tally';
});

const destination = computed(() =>
  storage.value === 'internal' ? 'Tiny Tally data folder' : folder.value ? `${folder.value}/${fileName.value}` : null,
);

async function chooseFolder() {
  const picked = await tiny.dialog.pickFolder();
  if (picked) {
    folder.value = picked;
    storage.value = 'folder';
  }
}

async function create() {
  nameError.value = name.value.trim() ? null : 'Enter your name.';
  countryError.value = country.value ? null : 'Choose the country your business is in.';
  const askRate = !!profile.value?.tax?.rateEditable && taxEnabled.value;
  const ppm = askRate ? parseRate(taxRate.value) : null;
  rateError.value = askRate && ppm === null
    ? (country.value === 'IN' ? 'Enter a GST rate between 0% and 50%, like 18.'
      : country.value === 'OTHER' ? 'Enter a tax rate between 0% and 50%, like 20.'
      : 'Enter your sales tax rate, like 8.875.')
    : null;
  provinceError.value = country.value === 'CA' && taxEnabled.value && !homeState.value ? 'Choose your province or territory.' : null;
  if (nameError.value || !country.value || rateError.value || provinceError.value) return;
  if (storage.value === 'folder' && !folder.value) {
    await chooseFolder();
    if (!folder.value) return;
  }
  creating.value = true;
  try {
    await api.createBooks({
      name: name.value.trim(),
      tradingName: tradingName.value.trim() || undefined,
      country: country.value,
      ...(country.value === 'OTHER' ? { currency: currency.value, taxName: taxName.value.trim() || 'Tax', taxClaimable: taxClaimable.value } : {}),
      fiscalYearStart: fiscalYearStart.value,
      taxEnabled: !!profile.value?.tax && taxEnabled.value,
      ...(ppm !== null ? { taxRatePpm: ppm } : {}),
      taxId: taxId.value.trim(),
      ...(country.value === 'CA' && homeState.value ? { homeState: homeState.value } : {}),
      dir: storage.value === 'internal' ? null : folder.value,
    });
    await refreshSession();
  } catch (e) {
    toast({ title: "Couldn't create books", content: errorMessage(e), tone: 'error' });
  } finally {
    creating.value = false;
  }
}

function closeDemoPicker() {
  if (!demoing.value) pickingDemo.value = false;
}

async function tryDemo(demoCountry: DemoCountry) {
  demoChoice.value = demoCountry;
  demoing.value = true;
  try {
    await api.createDemo(null, today(), demoCountry);
    await refreshSession();
    toast({ title: 'Demo books ready', content: 'Explore freely. They live in their own file and are separate from your real books.' });
  } catch (e) {
    toast({ title: "Couldn't create the demo", content: errorMessage(e), tone: 'error' });
  } finally {
    demoing.value = false;
    demoChoice.value = null;
    pickingDemo.value = false;
  }
}

async function forget(path: string) {
  session.recent = await api.forgetBooks(path);
}

function shortPath(path: string) {
  if (session.internalDir && path.startsWith(session.internalDir + '/')) return 'Stored internally';
  return path.slice(0, path.lastIndexOf('/'));
}
</script>

<template>
  <div class="Welcome">
    <div class="Welcome__theme">
      <Button type="plain" icon="mdi:tune-variant" tooltip="App settings" tooltip-position="left" @click="appSettingsPanel.visible = true" />
      <ThemeSwitch />
    </div>
    <div class="Welcome__inner">
      <header class="Welcome__header">
        <div class="Welcome__splash" role="img" aria-label="Tiny Tally: Simple. Free. Local." v-html="splash" />
        <Heading element="h1" class="sr-only">Welcome to Tiny Tally</Heading>
        <p class="subdued">Bookkeeping for small businesses. Your data stays in one file on your computer.</p>
      </header>

      <Banner v-if="props.notice" status="warning" title="Couldn't reopen your last books">
        <p>{{ props.notice }}</p>
        <Button
          v-if="props.noticePath"
          type="plain"
          @click="forget(props.noticePath)"
        >Remove from recent</Button>
      </Banner>

      <Card v-if="session.recent.length" title="Recent books">
        <CardSection>
          <ul class="Recent">
            <li v-for="r in session.recent" :key="r.path" class="Recent__row">
              <button class="Recent__open" type="button" @click="openBooksAt(r.path)">
                <span class="Recent__name"><span v-if="r.color" class="Recent__dot" :style="{ background: r.color }" />{{ r.name }}</span>
                <span class="Recent__path subdued">{{ shortPath(r.path) }}</span>
              </button>
              <Button type="plain" icon="mdi:close" tooltip="Remove from list" tooltip-position="left" @click="forget(r.path)" />
            </li>
          </ul>
        </CardSection>
      </Card>

      <Card title="Start new books">
        <CardSection>
          <FormLayout>
            <FormLayoutGroup>
              <TextField
                v-model="name"
                label="Your name"
                placeholder="e.g. Sam Rivera"
                required
                :error="nameError"
                @keydown.enter="create"
              />
              <TextField
                v-model="tradingName"
                label="Trading as (optional)"
                placeholder="e.g. Acme Design Studio"
                help-text="The name on your invoices. You can add more later."
                @keydown.enter="create"
              />
            </FormLayoutGroup>
            <Select
              v-model="country"
              label="Country"
              :options="COUNTRY_OPTIONS"
              placeholder="Choose…"
              required
              :error="countryError ?? undefined"
              :help-text="profile && country ? (profile.currencyEditable ? `${profile.summary} ${STAGE_HELP[COUNTRY_STAGE[country]]}` : `${profile.summary} Amounts are in ${profile.currency}. This can't be changed later. ${STAGE_HELP[COUNTRY_STAGE[country]]}`) : 'Sets the currency and tax rules.'"
            >
              <template #option="{ option }">
                <span class="CountryOption">
                  <span class="CountryOption__head">
                    {{ option.label }}
                    <Badge :status="stageStatus(option.stage)" size="small">{{ STAGE_LABEL[option.stage as Stage] }}</Badge>
                  </span>
                  <span class="subdued CountryOption__desc">{{ option.description }}</span>
                </span>
              </template>
              <template #display="{ selectedOptions }">
                <span v-if="selectedOptions[0]" class="CountryOption__head">
                  {{ selectedOptions[0].label }}
                  <Badge :status="stageStatus(selectedOptions[0].stage)" size="small">{{ STAGE_LABEL[selectedOptions[0].stage as Stage] }}</Badge>
                </span>
                <span v-else class="subdued">Choose…</span>
              </template>
            </Select>
            <template v-if="profile">
              <Select
                v-if="profile.currencyEditable"
                v-model="currency"
                label="Currency"
                :options="currencyOptions"
                searchable
                help-text="Can't be changed later."
              />
              <FormLayoutGroup>
                <Select v-model="fyMonth" label="Financial year starts" :options="monthOptions" />
                <Select v-model="fyDay" label="Day" :options="YEAR_START_DAYS" />
              </FormLayoutGroup>
              <ToggleSwitch v-if="profile.tax" v-model="taxEnabled" :label="profile.tax.registered.label" :help-text="profile.tax.registered.help" />
              <template v-if="country === 'OTHER' && taxEnabled">
                <FormLayoutGroup>
                  <TextField
                    v-model="taxName"
                    label="Tax name"
                    placeholder="e.g. VAT, GST, Sales tax"
                    help-text="Shown on invoices and reports."
                  />
                  <TextField
                    v-model="taxRate"
                    :label="`${taxName.trim() || 'Tax'} rate`"
                    suffix="%"
                    inputmode="decimal"
                    placeholder="e.g. 20"
                    required
                    :error="rateError"
                    help-text="You can change it in Settings."
                  />
                </FormLayoutGroup>
                <ToggleSwitch
                  v-model="taxClaimable"
                  label="Claim back tax paid on purchases"
                  help-text="Turn on for VAT or GST systems. Turn off for sales tax only charged on sales."
                />
              </template>
              <Select
                v-if="country === 'CA' && taxEnabled"
                v-model="homeState"
                label="Province or territory"
                :options="CA_PROVINCE_OPTIONS"
                placeholder="Choose…"
                required
                :error="provinceError ?? undefined"
                :help-text="CA_OTHER_TAX[homeState] ? `Tiny Tally tracks GST/HST only. ${CA_OTHER_TAX[homeState]} isn't tracked here, so keep it separately if you're registered for it.` : 'Where the business is. Purchases start at this rate.'"
              />
              <TextField
                v-if="profile.tax?.rateEditable && country !== 'OTHER' && taxEnabled"
                v-model="taxRate"
                :label="country === 'IN' ? 'GST rate' : 'Sales tax rate'"
                suffix="%"
                inputmode="decimal"
                :placeholder="country === 'IN' ? 'e.g. 18' : 'e.g. 8.875'"
                required
                :error="rateError"
                :help-text="country === 'IN' ? 'The rate on what you sell. Most professional services are 18%. You can change it in Settings.' : 'Your combined state and local rate. You can change it in Settings.'"
              />
              <TextField
                v-model="taxId"
                :label="`${profile.taxId.label} (optional)`"
                :placeholder="profile.taxId.placeholder"
                :error="profile.taxId.check(taxId) ?? undefined"
                help-text="Shown on your invoices. You can add it later in Settings."
              />
            </template>
            <ChoiceList v-model="storage" label="Where should your books live?" :options="storageOptions" />
            <div v-if="storage === 'folder'" class="Folder">
              <span class="Folder__path" :class="{ subdued: !folder }">
                {{ folder ? destination : 'No folder chosen yet' }}
              </span>
              <Button icon="mdi:folder-open-outline" @click="chooseFolder">
                {{ folder ? 'Change…' : 'Choose folder…' }}
              </Button>
            </div>
          </FormLayout>
        </CardSection>
        <CardSection>
          <div class="Actions">
            <Button type="plain" icon="mdi:file-outline" @click="pickAndOpenBooks">Open existing file…</Button>
            <Button type="primary" :loading="creating" @click="create">Create books</Button>
          </div>
        </CardSection>
      </Card>

      <div class="Demo">
        <span class="subdued">Just looking?</span>
        <Button type="plain" icon="mdi:storefront-outline" @click="pickingDemo = true">Try demo books</Button>
      </div>

      <Modal
        :visible="pickingDemo"
        title="Try demo books"
        :secondary-actions="[{ label: 'Cancel', disabled: demoing, onAction: closeDemoPicker }]"
        @close="closeDemoPicker"
      >
        <ModalSection>
          <p class="subdued DemoPick__hint">Which country? You get a small design studio with over a year of sample data, in its own file, separate from your real books.</p>
          <div class="DemoPick">
            <button
              v-for="c in DEMO_COUNTRIES"
              :key="c.value"
              type="button"
              class="DemoOption"
              :disabled="demoing"
              :aria-busy="demoChoice === c.value"
              @click="tryDemo(c.value)"
            >
              <span class="DemoOption__head">
                <strong>{{ c.label }}</strong>
                <Badge :status="stageStatus(c.stage)" size="small">{{ STAGE_LABEL[c.stage] }}</Badge>
                <span v-if="demoChoice === c.value" class="subdued DemoOption__busy">Setting up…</span>
              </span>
              <span class="subdued DemoOption__desc">{{ c.description }}</span>
            </button>
          </div>
        </ModalSection>
      </Modal>
    </div>
  </div>
</template>

<style scoped>
.Recent__dot {
  display: inline-block;
  width: 10px;
  height: 10px;
  border-radius: 50%;
  margin-right: 8px;
  vertical-align: 0;
}

.Demo {
  display: flex;
  justify-content: center;
  align-items: center;
  gap: 4px;
  font-size: 14px;
}

.DemoPick {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.CountryOption {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.CountryOption__head {
  display: inline-flex;
  gap: 8px;
  align-items: center;
}

.CountryOption__desc {
  font-size: 12.5px;
  line-height: 1.4;
}

.DemoOption {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 10px 12px;
  border: 1px solid var(--octans-border);
  border-radius: 8px;
  background: var(--octans-surface);
  color: var(--octans-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.DemoOption:hover:not(:disabled) {
  background: var(--octans-surface-hover);
}

.DemoOption:focus-visible {
  outline: 2px solid var(--octans-focus-ring);
  outline-offset: 2px;
}

.DemoOption:disabled {
  cursor: default;
}

.DemoOption:disabled:not([aria-busy='true']) {
  opacity: 0.5;
}

.DemoOption__head {
  display: flex;
  gap: 8px;
  align-items: center;
}

.DemoOption__busy {
  margin-left: auto;
  font-size: 12px;
}

.DemoOption__desc {
  font-size: 12.5px;
  line-height: 1.4;
}

.DemoPick__hint {
  margin: 0 0 12px;
}

.Welcome {
  min-height: 100%;
  display: flex;
  justify-content: center;
  padding: 48px 24px;
  background: var(--octans-surface-app);
  overflow: auto;
}

.Welcome__theme {
  position: fixed;
  top: 12px;
  right: 12px;
  display: flex;
  gap: 4px;
}

.Welcome__inner {
  width: 100%;
  max-width: 560px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.Welcome__header {
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
}

.Welcome__splash {
  width: 240px;
  padding: 12px;
}

.Welcome__splash :deep(svg) {
  display: block;
  width: 100%;
  height: auto;
}

.Recent {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.Recent__row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.Recent__open {
  font: inherit;
  color: var(--octans-text);
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  text-align: left;
  gap: 2px;
  padding: 8px 10px;
  border: 0;
  border-radius: 8px;
  background: none;
  cursor: pointer;
}

.Recent__open:hover,
.Recent__open:focus-visible {
  background: var(--octans-surface-hover);
}

.Recent__name {
  font-weight: 600;
}

.Recent__path {
  font-size: 12px;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.Folder {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-left: 28px;
}

.Folder__path {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  overflow-wrap: anywhere;
}

.Actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 12px;
}
</style>

<style>
/* Dark mode: the logo's navy, bar the face, becomes a soft white. */
html[data-octans-theme='dark'] .Welcome__splash .ttsLight {
  fill: #e6edf5;
}

html[data-octans-theme='dark'] .Welcome__splash .ttsHole {
  fill: var(--octans-surface-app);
}

@media (prefers-color-scheme: dark) {
  html:not([data-octans-theme='light']) .Welcome__splash .ttsLight {
    fill: #e6edf5;
  }

  html:not([data-octans-theme='light']) .Welcome__splash .ttsHole {
    fill: var(--octans-surface-app);
  }
}
</style>
