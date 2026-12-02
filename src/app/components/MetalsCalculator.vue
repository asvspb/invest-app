<script setup lang="ts">
import { computed } from "vue";
import { formatDecimal, formatNumber, formatRate } from "@shared/format";
import type { MetalsChannelId } from "@shared/metals-channels";
import { useMetalsCalculator } from "./useMetalsCalculator";

const {
  metal, amount, buyPrice, sellPrice, holdPeriod, hasDocs,
  cbrHint, cbrLoading, error, result,
  mode, basePrice, barsSpread, omsSpread, fundFee, exchangeFee, channels,
  baseSource, baseHint, exchangeLoading,
  onDigits, onDecimal, refreshCbrMetals, refreshGoldRate, calculate, clear,
  money, pct, units, signed, dec,
} = useMetalsCalculator();

const bestChannel = computed(
  () => channels.value?.channels.find((c) => c.channel === channels.value?.better) ?? null,
);

const channelLabel = (id: MetalsChannelId): string =>
  id === "exchange" && baseSource.value !== "exchange"
    ? `${CHANNEL_NAMES[id]} · модель от базы`
    : CHANNEL_NAMES[id];

const CHANNEL_NAMES: Record<MetalsChannelId, string> = {
  bars: "Слитки (банк)",
  oms: "ОМС",
  fund: "БПИФ",
  exchange: "Биржа (GLDRUB_TOM)",
};
</script>

<template>
  <div class="calculator-container">
    <h2 class="calculator-title">Калькулятор драгметаллов</h2>
    <div class="calc-layout">
      <div class="calc-form">
        <div class="invest-metal">
          <form @submit.prevent>
            <div class="form-group">
              <label for="metal-type">Металл</label>
              <div class="input-with-btn">
                <select id="metal-type" class="form-control form-select" v-model="metal">
                  <option value="Au">Au — Золото</option>
                  <option value="Ag">Ag — Серебро</option>
                  <option value="Pt">Pt — Платина</option>
                  <option value="Pd">Pd — Палладий</option>
                </select>
                <button type="button" class="btn btn-fetch" :class="{ loading: cbrLoading }"
                  @click="refreshCbrMetals">↻</button>
              </div>
              <small class="field-hint">Цена ЦБ: <span>{{ cbrHint }}</span></small>
            </div>

            <div class="form-group">
              <label for="metal-amount">Сумма в рублях (₽)</label>
              <input id="metal-amount" type="text" class="form-control" inputmode="numeric"
                :value="amount" @input="amount = onDigits($event)">
            </div>

            <div class="form-group">
              <label>Режим расчёта</label>
              <div class="form-check">
                <input id="metals-mode-deal" type="radio" name="metals-mode" value="deal" v-model="mode">
                <label for="metals-mode-deal">По ценам сделки</label>
              </div>
              <div class="form-check">
                <input id="metals-mode-channels" type="radio" name="metals-mode" value="channels" v-model="mode">
                <label for="metals-mode-channels">Сравнить каналы</label>
              </div>
            </div>

            <div v-if="mode === 'channels'">
              <div class="form-group">
                <label for="metals-base-price">Базовая цена (₽/г)</label>
                <div class="input-with-btn">
                  <input id="metals-base-price" type="text" class="form-control" inputmode="decimal"
                    :value="basePrice" @input="basePrice = onDecimal($event); baseSource = ''">
                  <button v-if="metal === 'Au'" type="button" class="btn btn-fetch"
                    :class="{ loading: exchangeLoading }" @click="refreshGoldRate">↻ Биржа</button>
                </div>
                <small class="field-hint" v-if="metal === 'Au'">{{ baseHint ||
                  "учётная цена ЦБ — кнопка ↻ у металла; биржевая — «↻ Биржа»" }}</small>
                <small class="field-hint" v-else>нет рублёвой биржевой котировки для этого металла</small>
              </div>
              <div class="form-row">
                <div class="form-group col-md-6">
                  <label for="metals-bars-spread">Слитки: спред, %</label>
                  <input id="metals-bars-spread" type="text" class="form-control" inputmode="decimal"
                    :value="barsSpread" @input="barsSpread = onDecimal($event)">
                </div>
                <div class="form-group col-md-6">
                  <label for="metals-oms-spread">ОМС: спред, %</label>
                  <input id="metals-oms-spread" type="text" class="form-control" inputmode="decimal"
                    :value="omsSpread" @input="omsSpread = onDecimal($event)">
                </div>
              </div>
              <div class="form-row">
                <div class="form-group col-md-6">
                  <label for="metals-fund-fee">БПИФ: комиссия, %</label>
                  <input id="metals-fund-fee" type="text" class="form-control" inputmode="decimal"
                    :value="fundFee" @input="fundFee = onDecimal($event)">
                </div>
                <div class="form-group col-md-6">
                  <label for="metals-exchange-fee">Биржа: комиссия, %</label>
                  <input id="metals-exchange-fee" type="text" class="form-control" inputmode="decimal"
                    :value="exchangeFee" @input="exchangeFee = onDecimal($event)">
                </div>
              </div>
              <small class="field-hint">Спреды и комиссии — допущения, проверяйте тарифы банка и
                брокера. Для Ag/Pt/Pd цена покупки слитков включает НДС 20%.</small>
            </div>

            <div class="form-row" v-if="mode === 'deal'">
              <div class="form-group col-md-6">
                <label for="metal-buy-price">Цена покупки (₽/г)</label>
                <input id="metal-buy-price" type="text" class="form-control" inputmode="decimal"
                  :value="buyPrice" @input="buyPrice = onDecimal($event)">
              </div>
              <div class="form-group col-md-6">
                <label for="metal-sell-price">Цена продажи (₽/г)</label>
                <input id="metal-sell-price" type="text" class="form-control" inputmode="decimal"
                  :value="sellPrice" @input="sellPrice = onDecimal($event)">
              </div>
            </div>
            <small class="field-hint" v-if="mode === 'deal'">НДС: для серебра, платины и палладия цена покупки у банка
              обычно включает НДС 20%, а цена выкупа — нет (разрыв ≈17% помимо спреда).
              По золоту НДС при продаже слитков отменён — уточните у банка.</small>

            <div class="form-group">
              <label for="metal-hold-period">Период владения (дней)</label>
              <input id="metal-hold-period" type="number" class="form-control" min="1" v-model="holdPeriod">
            </div>

            <div class="form-check">
              <input id="metal-has-docs" type="checkbox" v-model="hasDocs">
              <label for="metal-has-docs">Есть документы на покупку (иначе — вычет 250 000 ₽)</label>
            </div>

            <div class="button-group">
              <button type="button" class="btn btn-primary" @click="calculate">Рассчитать</button>
              <button type="button" class="btn btn-secondary" @click="clear">Очистить</button>
            </div>
          </form>
        </div>
      </div>

      <div class="calc-result">
        <div class="result" v-if="mode === 'channels'">
          <h2>Сравнение каналов</h2>
          <p v-if="!channels" class="field-hint">Укажите сумму и базовую цену (цена ЦБ — по «↻»).</p>
          <template v-else>
            <table class="fx-table">
              <thead>
                <tr><th>Канал</th><th>Покупка</th><th>Продажа</th><th>Издержки</th><th>На руках</th></tr>
              </thead>
              <tbody>
                <tr v-for="c in channels.channels" :key="c.channel">
                  <td>{{ channelLabel(c.channel) }}</td>
                  <td>{{ formatRate(c.buyPrice) }}</td>
                  <td>{{ formatRate(c.sellPrice) }}</td>
                  <td>{{ formatNumber(Math.abs(c.net)) }} ₽
                    <span class="spread-pct">{{ pct(c.costPercent) }}</span></td>
                  <td>{{ formatNumber(c.proceeds) }} ₽</td>
                </tr>
              </tbody>
            </table>
            <p>Выгоднее: <span>{{ channelLabel(channels.better) }},
              экономия ≈ {{ formatNumber(channels.savingsRub) }} ₽</span></p>
            <p v-if="bestChannel">Безубыток: +{{ formatDecimal(bestChannel.breakEvenGrowthPercent) }} %
              до {{ formatRate(bestChannel.breakEvenPrice) }} ₽/г
              ({{ channelLabel(bestChannel.channel) }})</p>
            <p class="field-hint">Экономия — разница между лучшим и худшим каналом при продаже
              по базовой цене. Спреды и комиссии — допущения.</p>
          </template>
        </div>
        <div class="result" v-else>
          <p v-if="error" class="field-hint">{{ error }}</p>
          <h2>Результат:
            <span :class="(result?.profit ?? 0) >= 0 ? 'profit-positive' : 'profit-negative'">
              {{ result ? signed(result.profit) : "0 ₽" }}
            </span>
          </h2>
          <p>Куплено грамм: <span>{{ units(result?.units) }}</span></p>
          <p>Получено ₽ при продаже: <span>{{ money(result?.rubAfterSell) }}</span></p>
          <p>Доходность за период: <span>{{ pct(result?.periodYield) }}</span></p>
          <p>Годовая доходность: <span>{{ pct(result?.yearlyYield) }}</span></p>
          <hr class="result-divider">
          <h3 class="deposit-title">Отклонение от учётной цены ЦБ</h3>
          <p>Покупка выше учётной цены: <span>{{ dec(result?.spreadBuy) }}</span>
            <span class="spread-pct">{{ pct(result?.marginBuy) }}</span></p>
          <p>Продажа ниже учётной цены: <span>{{ dec(result?.spreadSell) }}</span>
            <span class="spread-pct">{{ pct(result?.marginSell) }}</span></p>
          <p>Суммарное отклонение: <span>{{ dec(result?.totalSpread) }}</span>
            <span class="spread-pct">{{ pct(result?.marginTotal) }}</span></p>
          <hr class="result-divider">
          <h3 class="tax-title">Налог с продажи металла (ст. 217, 220 НК РФ)</h3>
          <p class="tax-info">Период владения: <span>{{ (result?.tax.holdingYears ?? 0).toFixed(1) }}</span> лет</p>
          <p class="tax-info">Льгота (≥3 лет): <span>{{ result?.tax.isExempt ? "Да (≥3 лет)" : "Нет" }}</span></p>
          <p class="tax-info">Вычет: <span>{{ money(result?.tax.deductionApplied) }}</span></p>
          <p class="tax-info">Облагаемый доход: <span>{{ money(result?.tax.taxableIncome) }}</span></p>
          <p class="tax-info tax-highlight">Налог к уплате:
            <span>{{ result?.tax.isExempt ? "0 ₽ (освобождено)" : money(result?.tax.taxAmount) }}</span></p>
          <p class="deposit-highlight final-deposit">ИТОГО на руках: <span>{{ money(result?.finalAmount) }}</span></p>
        </div>
      </div>
    </div>
  </div>
</template>
