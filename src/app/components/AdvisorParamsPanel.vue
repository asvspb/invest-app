<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { formatNumber, parseFormattedNumber } from "@shared/format";
import { calcIis3MinYears } from "@shared/advisor-tax";
import type { AdvisorReinvestMode } from "@shared/advisor-types";
import { SHIFT_PRESETS } from "./useAdvisorReinvest";

const capitalRaw = defineModel<string>("capitalRaw", { required: true });
const horizonRaw = defineModel<string>("horizonRaw", { required: true });
const stopRaw = defineModel<string>("stopRaw", { required: true });
const withdrawalRaw = defineModel<string>("withdrawalRaw", { required: true });
const cushionRaw = defineModel<string>("cushionRaw", { required: true });
const iisRaw = defineModel<string>("iisRaw", { required: true });
const iisOpenYearRaw = defineModel<string>("iisOpenYearRaw", { required: true });
const reinvestMode = defineModel<AdvisorReinvestMode>("reinvestMode", { required: true });
const yieldShiftPpRaw = defineModel<string>("yieldShiftPpRaw", { required: true });
const keyRateRaw = defineModel<string>("keyRateRaw", { required: true });
const maxKeyRateRaw = defineModel<string>("maxKeyRateRaw", { required: true });
const targetYieldRaw = defineModel<string>("targetYieldRaw", { required: true });
const targetCapitalRaw = defineModel<string>("targetCapitalRaw", { required: true });
const preserveMode = defineModel<"real" | "nominal" | "target">("preserveMode", { required: true });
const autobalance = defineModel<boolean>("autobalance", { required: true });

defineProps<{
  rateLoading: boolean;
  errorText: string;
}>();
const emit = defineEmits<{
  refreshRate: [];
}>();

/** Сворачиваемый блок «Потоки, ставки и цели» — по умолчанию свёрнут. */
const flowsOpen = ref(false);
watch(preserveMode, (mode) => {
  if (mode === "target") flowsOpen.value = true;
});
const flowsSummary = computed(() => {
  const modeTag = reinvestMode.value === "fdm_curve"
    ? "реинвест ФДМ"
    : reinvestMode.value === "target_roll" ? "ролловер" : "без реинв.";
  return `КС ${keyRateRaw.value}% · ИИС ${iisRaw.value} ₽ · ${modeTag}`
    + (parseFormattedNumber(withdrawalRaw.value) !== 0
      ? ` · изъятие ${withdrawalRaw.value} ₽`
      : "");
});

const iisTermHint = computed(() => {
  const open = Math.min(2040, Math.max(2024, Number.parseInt(iisOpenYearRaw.value, 10) || 2026));
  const minYears = calcIis3MinYears(open);
  return `Мин. срок ${minYears} лет → льгота с ${open + minYears} г.`;
});

function onSignedDecimal(event: Event): string {
  const input = event.target as HTMLInputElement;
  input.value = input.value.replace(",", ".").replace(/[^\d.-]/g, "");
  return input.value;
}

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
      <div class="adv-form-2">
        <div class="form-group">
          <label for="adv-iis">На ИИС-3 (₽)</label>
          <input id="adv-iis" type="text" class="form-control" inputmode="numeric"
            :value="iisRaw" @change="iisRaw = onMoney($event)">
          <small class="field-hint">НДФЛ внутри ИИС-3 не удерживается; вклады не размещаются</small>
        </div>
        <div class="form-group">
          <label for="adv-iis-open-year">Год открытия ИИС-3</label>
          <input id="adv-iis-open-year" type="number" class="form-control" min="2024" max="2040"
            :value="iisOpenYearRaw" @change="iisOpenYearRaw = ($event.target as HTMLInputElement).value">
          <small class="field-hint">{{ iisTermHint }}</small>
        </div>
      </div>
      <div class="form-group">
        <label for="adv-reinvest-mode">Реинвестирование облигаций</label>
        <select id="adv-reinvest-mode" class="form-control" v-model="reinvestMode">
          <option value="fdm_curve">В ФДМ по кривой КС (защитный)</option>
          <option value="target_roll">Ролловер в облигации (КС + спред)</option>
          <option value="none">Без реинвестирования купонов (0 %)</option>
        </select>
      </div>
      <div v-if="reinvestMode !== 'none'" class="form-group">
        <label for="adv-yield-shift">Сдвиг ставок реинвеста (п.п.)</label>
        <div class="adv-form-2">
          <input id="adv-yield-shift" type="text" class="form-control" inputmode="decimal"
            :value="yieldShiftPpRaw" @change="yieldShiftPpRaw = onSignedDecimal($event)">
          <div class="adv-presets" role="group" aria-label="Пресеты сдвига ставок">
            <button v-for="p in SHIFT_PRESETS" :key="p" type="button" class="adv-preset"
              :class="{ 'adv-preset-active': Number(yieldShiftPpRaw.replace(',', '.')) === p }"
              @click="yieldShiftPpRaw = String(p)">{{ p > 0 ? `+${p}` : p }} п.п.</button>
          </div>
        </div>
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
  <!-- Секция 3 («Распределение по классам») перенесена в правую колонку
       AdvisorCalculator.vue — donut с долями вместо тесной таблицы. -->
</template>
