<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { formatNumber, parseFormattedNumber } from "@shared/format";
import type { MuByClass } from "@shared/portfolio-mu";
import type { Allocation, AssetClassId } from "@shared/advisor-types";
import AdvisorAllocationTable from "./AdvisorAllocationTable.vue";

const capitalRaw = defineModel<string>("capitalRaw", { required: true });
const horizonRaw = defineModel<string>("horizonRaw", { required: true });
const stopRaw = defineModel<string>("stopRaw", { required: true });
const withdrawalRaw = defineModel<string>("withdrawalRaw", { required: true });
const cushionRaw = defineModel<string>("cushionRaw", { required: true });
const iisRaw = defineModel<string>("iisRaw", { required: true });
const keyRateRaw = defineModel<string>("keyRateRaw", { required: true });
const maxKeyRateRaw = defineModel<string>("maxKeyRateRaw", { required: true });
const targetYieldRaw = defineModel<string>("targetYieldRaw", { required: true });
const targetCapitalRaw = defineModel<string>("targetCapitalRaw", { required: true });
const preserveMode = defineModel<"real" | "nominal" | "target">("preserveMode", { required: true });
const autobalance = defineModel<boolean>("autobalance", { required: true });

const props = defineProps<{
  allocation: Allocation;
  capitalRub: number;
  mu: MuByClass;
  rateLoading: boolean;
  errorText: string;
}>();
const emit = defineEmits<{
  refreshRate: [];
  share: [id: AssetClassId, value: number];
}>();

/** Сворачиваемый блок «Потоки, ставки и цели» — по умолчанию свёрнут. */
const flowsOpen = ref(false);
watch(preserveMode, (mode) => {
  if (mode === "target") flowsOpen.value = true;
});
const flowsSummary = computed(
  () =>
    `КС ${keyRateRaw.value}% · ИИС ${iisRaw.value} ₽`
    + (parseFormattedNumber(withdrawalRaw.value) !== 0
      ? ` · изъятие ${withdrawalRaw.value} ₽`
      : ""),
);

function onMoney(event: Event): string {
  const input = event.target as HTMLInputElement;
  input.value = formatNumber(parseFormattedNumber(input.value));
  return input.value;
}

function onDecimal(event: Event): string {
  const input = event.target as HTMLInputElement;
  input.value = input.value.replace(",", ".").replace(/[^\d.]/g, "");
  return input.value;
}
</script>

<template>
  <!-- Секция 1: базовый профиль (всегда открыта) -->
  <div class="adv-params-sec">
    <div class="form-group">
      <label for="adv-capital">Капитал (₽)</label>
      <input id="adv-capital" type="text" class="form-control" inputmode="numeric"
        :value="capitalRaw" @change="capitalRaw = onMoney($event)">
    </div>
    <div class="adv-form-2">
      <div class="form-group">
        <label for="adv-horizon">Горизонт (лет)</label>
        <input id="adv-horizon" type="number" class="form-control" min="1" max="20"
          :value="horizonRaw" @change="horizonRaw = ($event.target as HTMLInputElement).value">
      </div>
      <div class="form-group">
        <label for="adv-stop">Стоп-триггер (%)</label>
        <input id="adv-stop" type="text" class="form-control" inputmode="decimal"
          :value="stopRaw" @change="stopRaw = onDecimal($event)">
      </div>
    </div>
    <div class="form-group">
      <label for="adv-preserve">Режим сохранения</label>
      <select id="adv-preserve" class="form-control" v-model="preserveMode">
        <option value="real">Сохранить реальную стоимость</option>
        <option value="nominal">Сохранить номинал</option>
        <option value="target">Максимум прибыли (по цели)</option>
      </select>
      <small v-if="preserveMode === 'target'" class="field-hint">
        Требуемая доходность = IRR к целевой сумме; цель выше потолка μ → «недостижимо».
        Стоп-триггер и лимиты риска действуют без послаблений
      </small>
    </div>
    <p v-if="errorText" class="form-error" role="alert">{{ errorText }}</p>
  </div>

  <!-- Секция 2: потоки, ставки и цели (сворачиваемая, авто-раскрытие при target) -->
  <div class="adv-params-sec">
    <button type="button" class="adv-collapse-btn" :aria-expanded="flowsOpen"
      aria-controls="adv-flows-body" @click="flowsOpen = !flowsOpen">
      <span>Потоки, ставки и цели
        <span class="adv-collapse-summary">{{ flowsSummary }}</span>
      </span>
      <svg class="adv-chevron" :class="{ open: flowsOpen }" width="14" height="14"
        viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M4 6l4 4 4-4" stroke="currentColor" stroke-width="1.6"
          stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </button>
    <div id="adv-flows-body" v-show="flowsOpen" class="adv-flows-body">
      <div class="adv-form-2">
        <div class="form-group">
          <label for="adv-withdrawal">Годовое изъятие (₽/год, номинал)</label>
          <input id="adv-withdrawal" type="text" class="form-control" inputmode="numeric"
            :value="withdrawalRaw" @change="withdrawalRaw = onMoney($event)">
          <small class="field-hint">Не индексируется; в режиме real инфляция учтена в требуемой доходности</small>
        </div>
        <div class="form-group">
          <label for="adv-cushion">Внешняя подушка (₽)</label>
          <input id="adv-cushion" type="text" class="form-control" inputmode="numeric"
            :value="cushionRaw" @change="cushionRaw = onMoney($event)">
          <small class="field-hint">Уменьшает Контур А, из капитала не вычитается</small>
        </div>
      </div>
      <div class="form-group">
        <label for="adv-iis">На ИИС-3 (₽)</label>
        <input id="adv-iis" type="text" class="form-control" inputmode="numeric"
          :value="iisRaw" @change="iisRaw = onMoney($event)">
        <small class="field-hint">НДФЛ внутри ИИС-3 не удерживается; аллокация одна [модель]</small>
      </div>
      <div class="adv-form-2">
        <div class="form-group">
          <label for="adv-keyrate">Ключевая ставка (%)</label>
          <div class="input-with-btn">
            <input id="adv-keyrate" type="text" class="form-control" inputmode="decimal"
              :value="keyRateRaw" @change="keyRateRaw = onDecimal($event)">
            <button type="button" class="btn btn-fetch" :class="{ loading: rateLoading }"
              aria-label="Обновить ключевую ставку ЦБ" @click="emit('refreshRate')">↻</button>
          </div>
        </div>
        <div class="form-group">
          <label for="adv-maxkeyrate">Макс. ставка года (%)</label>
          <input id="adv-maxkeyrate" type="text" class="form-control" inputmode="decimal"
            :value="maxKeyRateRaw" @change="maxKeyRateRaw = onDecimal($event)">
          <small class="field-hint">Максимальная ключевая ставка года — льгота по вкладам (§10)</small>
        </div>
      </div>
      <div class="adv-form-2">
        <div class="form-group">
          <label for="adv-target-yield">Цель по доходности (%)</label>
          <input id="adv-target-yield" type="text" class="form-control" inputmode="decimal"
            :value="targetYieldRaw" @change="targetYieldRaw = onDecimal($event)">
        </div>
        <div class="form-group">
          <label for="adv-target-capital">Целевая сумма (₽)</label>
          <input id="adv-target-capital" type="text" class="form-control" inputmode="numeric"
            :value="targetCapitalRaw" @change="targetCapitalRaw = onMoney($event)">
        </div>
      </div>
    </div>
  </div>

  <!-- Секция 3: распределение по классам (всегда открыта) -->
  <div class="adv-params-sec">
    <div class="adv-alloc-head">
      <h3>Распределение по классам</h3>
      <div class="form-check">
        <input id="adv-autobalance" type="checkbox" class="form-check-input"
          v-model="autobalance" title="Авто-балансировка долей к 100%">
        <label class="form-check-label" for="adv-autobalance">Авто-балансировка к 100%</label>
      </div>
    </div>
    <AdvisorAllocationTable :allocation="props.allocation" :capital-rub="props.capitalRub"
      :mu="props.mu" @share="(id, value) => emit('share', id, value)" />
  </div>
</template>
