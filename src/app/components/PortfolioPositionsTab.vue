<script setup lang="ts">
import { computed } from "vue";
import type { DriftRow, LotRow, ValuationLot } from "./usePortfolio";
import StackedBar, { type StackedBarSegment } from "./ui/StackedBar.vue";
import { usePortfolioCalendar } from "./usePortfolioCalendar";

const portfolioCalendar = usePortfolioCalendar();

const props = defineProps<{
  drift: DriftRow[];
  hasPolicy: boolean;
  openLots: LotRow[];
  valuationByLot: Record<number, ValuationLot>;
  factTotal: number;
  afterById: Record<string, number> | null;
  busy: boolean;
  money: (value: number) => string;
  round2: (value: number) => number;
}>();

const emit = defineEmits<{
  "open-add": [];
  "request-close": [lot: LotRow];
}>();

function corridor(target: number): number {
  return Math.max(3, 0.25 * target);
}

function outOfCorridor(row: DriftRow): boolean {
  return props.hasPolicy && Math.abs(row.delta) > corridor(row.target);
}

// Fill width from centre: 0 delta → 0 %, delta ≥ corridor → 50 % of the track.
function fillWidth(row: DriftRow): number {
  if (!props.hasPolicy) return 0;
  const ratio = Math.abs(row.delta) / corridor(row.target);
  return Math.min(50, Math.round(ratio * 50));
}

// Двухсторонняя шкала: отрицательный дрейф (недолив) растёт влево от оси.
function fillLeft(row: DriftRow): number {
  const width = fillWidth(row);
  return row.delta < 0 ? 50 - width : 50;
}

function afterClass(id: string): string {
  const after = props.afterById?.[id];
  return after === undefined ? "—" : `${props.round2(after * 100)} %`;
}

/** Визуализация фактической структуры портфеля (Stage 5B), при factTotal > 0. */
const factSegments = computed<StackedBarSegment[]>(() =>
  props.factTotal > 0
    ? props.drift.map((row) => ({
      id: row.id,
      label: row.name,
      value: row.fact,
      formattedValue: `${props.round2(row.fact)} % · ${props.money((props.factTotal * row.fact) / 100)} ₽`,
    }))
    : [],
);
</script>

<template>
  <section class="pf-section">
    <div class="pf-section-head">
      <h3>Факт vs Политика</h3>
      <p class="pf-section-meta">
        Факт: {{ money(factTotal) }} ₽<template v-if="!hasPolicy"> · политика не утверждена</template>
      </p>
    </div>
    <StackedBar v-if="factSegments.length > 0" :segments="factSegments" title="Фактическая структура портфеля" />
    <div class="table-scroll">
      <table class="pf-table">
        <thead>
          <tr><th class="pf-col-left">Класс</th><th>Цель</th><th>Факт</th><th>Отклонение от коридора</th><th>После плана</th></tr>
        </thead>
        <tbody>
          <tr v-for="row in drift" :key="row.id" :class="outOfCorridor(row) ? 'pf-drift-warn' : ''">
            <td class="pf-col-left">{{ row.name }}</td>
            <td class="tabular-nums">{{ hasPolicy ? `${round2(row.target)} %` : "—" }}</td>
            <td class="tabular-nums">{{ round2(row.fact) }} %</td>
            <td>
              <span v-if="hasPolicy" class="pf-drift-cell">
                <span class="pf-drift-track" :class="{ 'pf-drift-out': outOfCorridor(row) }">
                  <span class="pf-drift-fill" :class="{ 'pf-drift-out': outOfCorridor(row) }"
                    :style="{ width: `${fillWidth(row)}%`, left: `${fillLeft(row)}%` }" />
                </span>
                <span class="tabular-nums">{{ row.delta > 0 ? "+" : "" }}{{ round2(row.delta) }} п.п.</span>
                <span v-if="outOfCorridor(row)" class="pf-drift-flag">вне коридора</span>
              </span>
              <template v-else>—</template>
            </td>
            <td class="tabular-nums">{{ afterClass(row.id) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>

  <section class="pf-section">
    <div class="pf-section-head">
      <h3>Открытые лоты ({{ openLots.length }})</h3>
    </div>
    <div v-if="openLots.length === 0" class="empty-state">
      <span class="empty-state-title">В портфеле пока нет открытых лотов</span>
      Добавьте первую позицию, чтобы отслеживать дрейф и переоценку.
      <div>
        <button type="button" class="btn btn-primary" @click="emit('open-add')">+ Добавить первый лот</button>
      </div>
    </div>
    <template v-else>
      <p v-if="portfolioCalendar.topEvents.value.length > 0" class="pf-section-meta pf-cal-strip">
        {{ portfolioCalendar.uiText.STRIP_TITLE }} (до {{ portfolioCalendar.topEvents.value.length }}):
        <span v-for="event in portfolioCalendar.topEvents.value" :key="event.id" class="pf-cal-strip-item"
          :title="event.details ?? event.title">
          {{ event.date }} — {{ event.title }}<template v-if="(event.daysUntil ?? 0) === 0"> (сегодня)</template><template v-else> (через {{ event.daysUntil }} дн.)</template>
        </span>
      </p>
      <div class="table-scroll">
        <table class="pf-table">
          <thead>
            <tr><th class="pf-col-left">Счёт</th><th class="pf-col-left">Инструмент</th><th>Кол-во</th><th>Цена, ₽</th><th>Оценка, ₽</th><th></th></tr>
          </thead>
          <tbody>
            <tr v-for="lot in openLots" :key="lot.id">
              <td class="pf-col-left">{{ lot.account_type }}</td>
              <td class="pf-col-left">
                <span class="pf-secid">{{ lot.secid }}</span>
                <span class="pf-lot-title">{{ lot.title }}</span>
                <span v-for="badge in portfolioCalendar.badgesByLotSecid.value.get(lot.secid) ?? []"
                  :key="badge.event.id" class="pf-cal-badge" :title="badge.title">{{ badge.label }}</span>
              </td>
              <td class="tabular-nums">{{ lot.quantity }}</td>
              <td class="tabular-nums">
                {{ money(valuationByLot[lot.id]?.priceRub ?? lot.avg_buy_price) }}
                <span v-if="valuationByLot[lot.id]?.stale" title="устаревшая цена / цена покупки">*</span>
              </td>
              <td class="tabular-nums">{{ valuationByLot[lot.id] ? money(valuationByLot[lot.id]?.valueRub ?? 0) : "—" }}</td>
              <td>
                <button type="button" class="btn btn-secondary btn-sm" :disabled="busy"
                  @click="emit('request-close', lot)">Закрыть</button>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="pf-section-meta">* — цена устарела или котировка недоступна, взята цена покупки.</p>
    </template>
  </section>
</template>
