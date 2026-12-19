<script setup lang="ts">
import { computed } from "vue";
import { formatNumber } from "@shared/format";
import type {
  Iis3ComparisonResult,
  Iis3PortfolioEvaluation,
  Iis3PortfolioOutcome,
  Iis3ScenarioConfig,
} from "@shared/advisor-iis3-types";

const props = defineProps<{
  comparison: Iis3ComparisonResult;
  activePortfolioId: string;
  config: Iis3ScenarioConfig;
}>();

const evaluations = computed(() => props.comparison.evaluations);
const scenarios = computed(() => props.comparison.scenarios);
const ranking = computed(() => props.comparison.ranking);

function mln(value: number): string {
  return (value / 1_000_000).toFixed(2);
}
function rub(value: number): string {
  return `${formatNumber(value)} ₽`;
}
function pct(value: number): string {
  return `${value.toFixed(2)} %`;
}
function badges(ev: Iis3PortfolioEvaluation): string[] {
  const out: string[] = [];
  if (ranking.value.maximinId === ev.portfolioId) out.push("Maximin");
  if (ranking.value.maxAverageId === ev.portfolioId) out.push("Max-Среднее");
  if (ranking.value.minSpreadId === ev.portfolioId) out.push("Мин. размах");
  return out;
}
function outcomeFor(ev: Iis3PortfolioEvaluation, scenarioId: string): Iis3PortfolioOutcome | null {
  return ev.outcomes.find((item) => item.scenarioId === scenarioId) ?? null;
}
function worstOutcome(ev: Iis3PortfolioEvaluation): Iis3PortfolioOutcome | null {
  return outcomeFor(ev, ev.stats.worstScenarioId) ?? ev.outcomes[0] ?? null;
}
function cellNet(ev: Iis3PortfolioEvaluation, scenarioId: string): string {
  return mln(outcomeFor(ev, scenarioId)?.netTerminalRub ?? 0);
}
function cellCagr(ev: Iis3PortfolioEvaluation, scenarioId: string): string {
  return pct(outcomeFor(ev, scenarioId)?.cagrPct ?? 0);
}
function worstTax(ev: Iis3PortfolioEvaluation): number {
  return worstOutcome(ev)?.tax.taxRub ?? 0;
}
function savedByBenefits(ev: Iis3PortfolioEvaluation): number {
  const outcome = worstOutcome(ev);
  if (!outcome) return 0;
  return outcome.tax.savedByExitExemptionRub + outcome.tax.savedByContributionDeductionRub;
}
function taxBadge(ev: Iis3PortfolioEvaluation): string {
  const outcome = worstOutcome(ev);
  if (!outcome) return "—";
  return outcome.tax.iisExempt
    ? `ИИС-3: льгота действует (с ${outcome.tax.term.unlockYear})`
    : "Досрочное закрытие — НДФЛ по 363-ФЗ";
}
function warningText(ev: Iis3PortfolioEvaluation): string | null {
  const outcome = worstOutcome(ev);
  if (!outcome) return null;
  if (outcome.tax.warningRu) return outcome.tax.warningRu;
  const capOutcome = ev.outcomes.find((item) => item.tax.capExceeded);
  if (!capOutcome) return null;
  return `Прибыль ${mln(capOutcome.tax.profitRub)} млн ₽ > 30 млн ₽ → НДФЛ с превышения`
    + ` ${rub(capOutcome.tax.taxRub)} («${capOutcome.labelRu}»).`;
}
</script>

<template>
  <div class="iis3-matrix">
    <h4 class="iis3-block-title">Ранжирование составов</h4>
    <p v-if="evaluations.length === 0" class="iis3-hint">Добавьте хотя бы один состав для расчёта.</p>
    <template v-else>
      <div class="iis3-table-wrap">
        <table class="adv-table iis3-rank-table">
          <thead>
            <tr>
              <th>Состав</th>
              <th>Ранги</th>
              <th class="iis3-num">Худший, млн ₽</th>
              <th class="iis3-num">Средний, млн ₽</th>
              <th class="iis3-num">Лучший, млн ₽</th>
              <th class="iis3-num">Размах, млн ₽</th>
              <th>CAGR худш. / сред.</th>
              <th class="iis3-num">НДФЛ (худш.)</th>
              <th class="iis3-num">Сэкономлено льготами</th>
              <th>Статус ИИС-3</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="ev in evaluations" :key="ev.portfolioId"
              :class="{ 'iis3-row-active': ev.portfolioId === props.activePortfolioId }">
              <td>
                <strong>{{ ev.name }}</strong>
                <div class="iis3-sub">Вложено: {{ formatNumber(ev.capitalRub) }} ₽</div>
              </td>
              <td>
                <span v-for="badge in badges(ev)" :key="badge" class="iis3-badge">{{ badge }}</span>
                <span v-if="badges(ev).length === 0" class="iis3-hint">—</span>
              </td>
              <td class="iis3-num">{{ mln(ev.stats.worstNetRub) }}</td>
              <td class="iis3-num">{{ mln(ev.stats.averageNetRub) }}</td>
              <td class="iis3-num">{{ mln(ev.stats.bestNetRub) }}</td>
              <td class="iis3-num">{{ mln(ev.stats.spreadRub) }}</td>
              <td class="iis3-num">{{ pct(ev.stats.worstCagrPct) }} / {{ pct(ev.stats.averageCagrPct) }}</td>
              <td class="iis3-num">{{ rub(worstTax(ev)) }}</td>
              <td class="iis3-num">{{ rub(savedByBenefits(ev)) }}</td>
              <td>
                <span>{{ taxBadge(ev) }}</span>
                <p v-if="warningText(ev)" class="iis3-warn">{{ warningText(ev) }}</p>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <h4 class="iis3-block-title">Матрица сценариев — итог нетто, млн ₽ / CAGR</h4>
      <div class="iis3-table-wrap">
        <table class="adv-table iis3-scenario-table">
          <thead>
            <tr>
              <th>Состав</th>
              <th v-for="scenario in scenarios" :key="scenario.id"
                :class="{ 'iis3-stress-col': scenario.isStress }">
                {{ scenario.labelRu }}
                <div class="iis3-sub">{{ scenario.isStress ? "стресс" : scenario.forecastCurve ? "прогноз" : `ЦБ ${scenario.cbrRatePct}%` }}</div>
              </th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="ev in evaluations" :key="ev.portfolioId"
              :class="{ 'iis3-row-active': ev.portfolioId === props.activePortfolioId }">
              <td><strong>{{ ev.name }}</strong></td>
              <td v-for="scenario in scenarios" :key="scenario.id" class="iis3-num"
                :class="{
                  'iis3-stress-col': scenario.isStress,
                  'iis3-worst': scenario.id === ev.stats.worstScenarioId,
                }">
                <strong>{{ cellNet(ev, scenario.id) }}</strong>
                <div class="iis3-sub">{{ cellCagr(ev, scenario.id) }}</div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="iis3-hint">
        Учтено: купоны и номинал реинвестируются по ставке ЦБ; для облигаций длиннее горизонта —
        выход по YTM сценария; НДФЛ ИИС-3 по 363-ФЗ (льгота до 30 млн ₽ прибыли, вычет на взнос
        {{ formatNumber(props.config.annualContributionRub) }} ₽/год).
        <span v-if="props.config.forecastBranch?.enabled">Прогноз КС показан справочно и не влияет на ранжирование стресс-сетки.</span>
      </p>
    </template>
  </div>
</template>
