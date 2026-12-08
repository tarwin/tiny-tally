<script setup lang="ts">
// An account's balance over time: a stepped line (a balance holds until the
// next transaction), with a crosshair and tooltip on hover. SVG for the line,
// HTML for text, so labels don't stretch and both take the theme's tokens.
import { computed, ref } from 'vue';
import { formatDay } from '../lib/dates';
import { formatMoney, minorDigits } from '../lib/money';

const props = defineProps<{
  points: { date: string; balance: number }[];
  currency: string;
  /** Credit cards: plot what's owed (the balance negated), so up means more debt. */
  owed?: boolean;
  /** What the line is, in the tooltip; defaults to Balance, or Owed for a card. */
  label?: string;
  /** Clicking picks the day under the pointer (emits `pick`), and the tooltip says so. */
  pickable?: boolean;
}>();
const emit = defineEmits<{ pick: [date: string] }>();

const W = 1000;
const H = 200;

const dayNo = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / 86_400_000;
};

const series = computed(() => props.points.map((p) => ({ date: p.date, day: dayNo(p.date), value: props.owed ? -p.balance : p.balance })));
const first = computed(() => series.value[0]?.day ?? 0);
const last = computed(() => series.value[series.value.length - 1]?.day ?? 0);
const drawable = computed(() => series.value.length > 1 && last.value > first.value);

/** A y range on round numbers that always includes zero, with 3–6 gridlines. */
const scale = computed(() => {
  const values = series.value.map((p) => p.value);
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const span = hi - lo || 100 * 10 ** minorDigits(props.currency);
  const raw = span / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((s) => span / s <= 5)!;
  // A sliver past zero (a card briefly in credit) shouldn't add a whole empty
  // step: the edge then sits at the value itself, with no gridline of its own.
  const edge = (v: number, round: (n: number) => number) => (v !== 0 && Math.abs(v) < step / 4 ? v : round(v / step) * step);
  const min = edge(lo, Math.floor);
  const max = Math.max(edge(hi, Math.ceil), min + step);
  const ticks: number[] = [];
  // `+ 0` turns -0 (from rounding a small negative up) into 0, so it isn't labelled "-$0".
  for (let v = Math.ceil(min / step) * step + 0; v <= max + step / 1000; v += step) ticks.push(v);
  return { min, max, ticks };
});

const x = (day: number) => ((day - first.value) / (last.value - first.value)) * W;
const y = (v: number) => H - ((v - scale.value.min) / (scale.value.max - scale.value.min)) * H;
const pctY = (v: number) => `${(y(v) / H) * 100}%`;

const line = computed(() => {
  const s = series.value;
  if (!drawable.value) return '';
  let d = `M${x(s[0].day)},${y(s[0].value)}`;
  for (let i = 1; i < s.length; i++) d += `H${x(s[i].day)}V${y(s[i].value)}`;
  return d;
});
const area = computed(() => (line.value ? `${line.value}H${W}V${y(0)}H0Z` : ''));

const compact = computed(() => {
  const f = new Intl.NumberFormat(undefined, {
    style: 'currency',
    currency: props.currency,
    currencyDisplay: 'narrowSymbol',
    notation: 'compact',
    maximumFractionDigits: 1,
  });
  return (minor: number) => f.format(minor / 10 ** minorDigits(props.currency));
});

const money = (v: number) => formatMoney(v, props.currency);

/** Hover: the point in force on the day under the pointer. */
const plot = ref<HTMLElement | null>(null);
const hover = ref<{ day: number; index: number } | null>(null);

function onMove(e: PointerEvent) {
  const box = plot.value!.getBoundingClientRect();
  const frac = Math.min(1, Math.max(0, (e.clientX - box.left) / box.width));
  const day = Math.round(first.value + frac * (last.value - first.value));
  let index = 0;
  while (index + 1 < series.value.length && series.value[index + 1].day <= day) index++;
  hover.value = { day, index };
}

const tip = computed(() => {
  if (!hover.value) return null;
  const p = series.value[hover.value.index];
  const date = new Date(hover.value.day * 86_400_000).toISOString().slice(0, 10);
  const leftPct = (x(hover.value.day) / W) * 100;
  return { date, value: p.value, left: `${leftPct}%`, top: pctY(p.value), flip: leftPct > 60 };
});

function onClick() {
  if (props.pickable && tip.value) emit('pick', tip.value.date);
}

const label = computed(() => props.label ?? (props.owed ? 'Owed' : 'Balance'));
const summary = computed(() => {
  const s = series.value;
  if (!drawable.value) return '';
  return `${label.value} from ${formatDay(s[0].date)} to ${formatDay(s[s.length - 1].date)}: ${money(s[0].value)} to ${money(s[s.length - 1].value)}`;
});
</script>

<template>
  <div v-if="drawable" class="Chart" role="img" :aria-label="summary">
    <div class="Chart__body">
      <div class="Chart__y subdued" aria-hidden="true">
        <span v-for="t in scale.ticks" :key="t" :style="{ top: pctY(t) }">{{ compact(t) }}</span>
      </div>
      <div ref="plot" class="Chart__plot" :class="{ 'Chart__plot--pickable': pickable }" @click="onClick" @pointermove="onMove" @pointerleave="hover = null">
        <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" aria-hidden="true">
          <line
            v-for="t in scale.ticks"
            :key="t"
            :class="t === 0 ? 'Zero' : 'Grid'"
            x1="0"
            :x2="W"
            :y1="y(t)"
            :y2="y(t)"
            vector-effect="non-scaling-stroke"
          />
          <path class="Area" :d="area" />
          <path class="Line" :d="line" vector-effect="non-scaling-stroke" />
          <line v-if="tip" class="Cross" :x1="x(hover!.day)" :x2="x(hover!.day)" y1="0" :y2="H" vector-effect="non-scaling-stroke" />
        </svg>
        <template v-if="tip">
          <i class="Dot" :style="{ left: tip.left, top: tip.top }" />
          <div class="Tip" :class="{ 'Tip--left': tip.flip }" :style="{ left: tip.left }">
            <strong>{{ formatDay(tip.date) }}</strong>
            <div>{{ label }} <span class="money">{{ money(tip.value) }}</span></div>
            <span v-if="pickable" class="subdued Tip__hint">Click to show transactions</span>
          </div>
        </template>
      </div>
    </div>
    <div class="Chart__x subdued" aria-hidden="true">
      <span>{{ formatDay(series[0].date) }}</span>
      <span>{{ formatDay(series[series.length - 1].date) }}</span>
    </div>
  </div>
</template>

<style scoped>
.Chart {
  margin-bottom: 16px;
}

.Chart__body {
  display: flex;
  gap: 8px;
  height: 150px;
}

.Chart__y {
  position: relative;
  width: 56px;
  flex: none;
  font-size: 11px;
}

.Chart__y span {
  position: absolute;
  right: 0;
  transform: translateY(-50%);
  white-space: nowrap;
}

.Chart__plot {
  position: relative;
  flex: 1;
  min-width: 0;
  cursor: crosshair;
}

svg {
  display: block;
  width: 100%;
  height: 100%;
  overflow: visible;
}

.Grid {
  stroke: var(--octans-border);
  stroke-width: 1;
  opacity: 0.6;
}

.Zero {
  stroke: var(--octans-border-strong);
  stroke-width: 1;
}

.Area {
  fill: var(--octans-primary);
  opacity: 0.1;
}

.Line {
  fill: none;
  stroke: var(--octans-primary);
  stroke-width: 2;
  stroke-linejoin: round;
}

.Cross {
  stroke: var(--octans-text-subdued);
  stroke-width: 1;
  stroke-dasharray: 3 3;
}

.Dot {
  position: absolute;
  width: 10px;
  height: 10px;
  margin: -5px 0 0 -5px;
  border-radius: 50%;
  background: var(--octans-primary);
  box-shadow: 0 0 0 2px var(--octans-surface);
  pointer-events: none;
}

.Tip {
  position: absolute;
  top: 0;
  margin-left: 12px;
  z-index: 2;
  min-width: 170px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--octans-border);
  background: var(--octans-surface-raised);
  box-shadow: 0 4px 14px rgb(0 0 0 / 0.12);
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  pointer-events: none;
}

.Tip--left {
  margin-left: 0;
  transform: translateX(calc(-100% - 12px));
}

.Tip div {
  display: flex;
}

.Chart__plot--pickable {
  cursor: pointer;
}

.Tip__hint {
  font-size: 11px;
}

.Tip .money {
  margin-left: auto;
  padding-left: 12px;
}

.Chart__x {
  display: flex;
  justify-content: space-between;
  margin: 6px 0 0 64px;
  font-size: 11px;
}
</style>
