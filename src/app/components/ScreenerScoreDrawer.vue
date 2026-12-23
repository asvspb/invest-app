<script setup lang="ts">
import { computed } from "vue";
import AppDrawer from "./ui/AppDrawer.vue";
import BondCreditStressPanel from "./BondCreditStressPanel.vue";
import type { ProvenanceTag, ScreenerItem } from "@shared/screener-types";

const props = defineProps<{
  item: ScreenerItem | null;
  inSandbox?: boolean;
}>();

const emit = defineEmits<{
  close: [];
  addSandbox: [item: ScreenerItem];
  openSandbox: [];
}>();

const PROVENANCE_LABEL: Record<ProvenanceTag, string> = {
  fact_iss: "[факт: MOEX ISS]",
  fact_cbr: "[факт: ЦБ РФ]",
  passport: "[паспорт]",
  model: "[модель]",
};

const GRADE_TITLE: Record<ScreenerItem["grade"], string> = {
  A: "Грейд A · Лидер надёжности",
  B: "Грейд B · Надёжный",
  C: "Грейд C · Допустимый",
  REJECT: "REJECT · Отсеян ситом",
};

const subtitle = computed(() =>
  props.item ? `${props.item.secid}${props.item.isin ? ` · ${props.item.isin}` : ""} · ${props.item.subCategoryRu}` : "",
);
</script>

<template>
  <AppDrawer :open="props.item !== null" :title="props.item?.shortName ?? ''" :subtitle="subtitle" @close="emit('close')">
    <div v-if="props.item" class="scr-drawer">
      <div class="scr-drawer-status">
        <span class="scr-grade" :class="`scr-grade-${props.item.grade.toLowerCase()}`">
          {{ GRADE_TITLE[props.item.grade] }}
        </span>
        <strong v-if="props.item.passedGates" class="tabular-nums">{{ props.item.score }} / 100 баллов</strong>
      </div>

      <section v-if="!props.item.passedGates" class="scr-drawer-sec">
        <h4>Причины отсева (Ступень 1 · Knock-Out)</h4>
        <ul class="scr-reasons">
          <li v-for="reason in props.item.rejectReasonsRu" :key="reason">{{ reason }}</li>
        </ul>
      </section>

      <section v-else class="scr-drawer-sec">
        <h4>Расчёт рейтинга (Ступень 2 · 0–100)</h4>
        <p class="field-hint">Все жёсткие гейты надёжности (Ступень 1) пройдены без нарушений.</p>
        <div class="scr-breakdown">
          <div v-for="b in props.item.breakdown" :key="b.key" class="scr-bd-row">
            <div class="scr-bd-head">
              <span>{{ b.labelRu }}</span>
              <strong class="tabular-nums">{{ b.points }} / {{ b.maxPoints }}</strong>
            </div>
            <div class="scr-bd-bar">
              <div class="scr-bd-fill" :style="{ width: `${Math.min(100, (b.points / b.maxPoints) * 100)}%` }"></div>
            </div>
            <div class="scr-bd-meta">
              <span>{{ b.actualRu }}</span>
              <span class="scr-tag">{{ PROVENANCE_LABEL[b.provenance] }}</span>
            </div>
          </div>
        </div>
      </section>

      <section v-if="props.item.creditStress" class="scr-drawer-sec">
        <BondCreditStressPanel :stress="props.item.creditStress" />
      </section>

      <section v-if="props.item.group !== 'indices'" class="scr-drawer-sec">
        <h4>Налоговый контур и ликвидность</h4>
        <dl class="scr-kv">
          <div><dt>ИИС-3</dt><dd>{{ props.item.iis3Eligible ? "Доступно" : "Недоступно" }}</dd></div>
          <div><dt>ЛДВ 3+ года</dt><dd>{{ props.item.ldvEligible ? "Применимо" : "Нет" }}</dd></div>
          <div><dt>Спред стакана</dt><dd>{{ props.item.spreadBps !== null ? `${props.item.spreadBps} б.п.` : "Стакан закрыт" }}</dd></div>
          <div v-if="props.item.maturityDate"><dt>Погашение</dt><dd>{{ props.item.maturityDate }}</dd></div>
        </dl>
      </section>

      <div v-if="props.item.group !== 'indices'" class="scr-row-actions">
        <button type="button" class="btn btn-primary btn-sm" @click="emit('addSandbox', props.item)">
          {{ props.inSandbox ? "✓ Уже в конструкторе" : "+ Добавить в конструктор" }}
        </button>
        <button type="button" class="btn btn-secondary btn-sm" @click="emit('openSandbox')">
          Перейти в конструктор
        </button>
      </div>
    </div>
  </AppDrawer>
</template>
