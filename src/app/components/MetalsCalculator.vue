<script setup lang="ts">
import { computed } from "vue";
import { formatDecimal, formatNumber, formatRate } from "@shared/format";
import type { MetalsChannelId } from "@shared/metals-channels";
import { useMetalsCalculator } from "./useMetalsCalculator";
import CompareBars, { type CompareBarItem } from "./ui/CompareBars.vue";
import MetalsGliHurdleBar from "./MetalsGliHurdleBar.vue";

const {
  metal, amount, buyPrice, sellPrice, holdPeriod, hasDocs,
  cbrHint, cbrLoading, error, result,
  mode, basePrice, barsSpread, omsSpread, fundFee, exchangeFee, channels,
  baseSource, baseHint, exchangeLoading,
  onDigits, onDecimal, refreshCbrMetals, refreshGoldRate, calculate, clear,
  money, pct, units, signed, dec,
} = useMetalsCalculator();

const CHANNEL_NAMES: Record<MetalsChannelId, string> = {
  bars: "Слитки (банк)",
  oms: "ОМС",
  fund: "БПИФ",
  exchange: "Биржа (GLDRUB_TOM)",
};

const channelLabel = (id: MetalsChannelId): string =>
  id === "exchange" && baseSource.value !== "exchange"
    ? `${CHANNEL_NAMES[id]} · модель от базы`
    : CHANNEL_NAMES[id];

const channelBars = computed<CompareBarItem[]>(() => {
  const data = channels.value;
  if (!data) return [];
  const better = data.better;
  return data.channels.map((c) => ({
    id: c.channel,
    label: CHANNEL_NAMES[c.channel],
    value: c.proceeds,
    formattedValue: `${formatNumber(c.proceeds)} ₽`,
    highlight: c.channel === better,
    badge: c.channel === better ? "выгоднее" : undefined,
  }));
});

const dealRows = computed(() => {
  const r = result.value;
  if (!r) return [];
  const isExempt = r.tax.isExempt;
  return [
    { term: "Куплено грамм", value: units(r.units) },
    { term: "Получено ₽ при продаже", value: money(r.rubAfterSell) },
    { term: "Доходность за период", value: pct(r.periodYield) },
    { term: "Годовая доходность", value: pct(r.yearlyYield) },
    { term: "Покупка выше учётной цены", value: `${dec(r.spreadBuy)} (${pct(r.marginBuy)})` },
    { term: "Продажа ниже учётной цены", value: `${dec(r.spreadSell)} (${pct(r.marginSell)})` },
    { term: "Суммарное отклонение", value: `${dec(r.totalSpread)} (${pct(r.marginTotal)})` },
    { term: "Период владения", value: `${r.tax.holdingYears.toFixed(1)} лет` },
    { term: "Льгота (≥3 лет)", value: isExempt ? "Да (≥3 лет)" : "Нет" },
    { term: "Вычет", value: money(r.tax.deductionApplied) },
    { term: "Облагаемый доход", value: money(r.tax.taxableIncome) },
    { term: "Налог к уплате", value: isExempt ? "0 ₽ (освобождено)" : money(r.tax.taxAmount), strong: true },
    { term: "ИТОГО на руках", value: money(r.finalAmount), strong: true },
  ];
});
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
              <label for="metal-amount">Сумма в рублях</label>
              <div class="input-unit" data-unit="₽">
                <input id="metal-amount" type="text" class="form-control" inputmode="numeric"
                  :value="amount" @input="amount = onDigits($event)">
              </div>
            </div>

            <div class="form-group">
              <label>Режим расчёта</label>
              <div class="calc-checks">
                <div class="form-check">
                  <input id="metals-mode-deal" type="radio" name="metals-mode" value="deal" v-model="mode">
                  <label for="metals-mode-deal">По ценам сделки</label>
                </div>
                <div class="form-check">
                  <input id="metals-mode-channels" type="radio" name="metals-mode" value="channels"
                    v-model="mode">
                  <label for="metals-mode-channels">Сравнить каналы</label>
                </div>
              </div>
            </div>

            <div v-if="mode === 'channels'">
              <div class="form-group">
                <label for="metals-base-price">Базовая цена</label>
                <div class="input-with-btn">
                  <div class="input-unit" data-unit="₽/г">
                    <input id="metals-base-price" type="text" class="form-control" inputmode="decimal"
                      :value="basePrice" @input="basePrice = onDecimal($event); baseSource = ''">
                  </div>
                  <button v-if="metal === 'Au'" type="button" class="btn btn-fetch"
                    :class="{ loading: exchangeLoading }" @click="refreshGoldRate">↻ Биржа</button>
                </div>
                <small class="field-hint" v-if="metal === 'Au'">{{ baseHint ||
                  "учётная цена ЦБ — кнопка ↻ у металла; биржевая — «↻ Биржа»" }}</small>
                <small class="field-hint" v-else>нет рублёвой биржевой котировки для этого металла</small>
              </div>
              <div class="form-row">
                <div class="form-group col-md-6">
                  <label for="metals-bars-spread">Слитки: спред</label>
                  <div class="input-unit" data-unit="%">
                    <input id="metals-bars-spread" type="text" class="form-control" inputmode="decimal"
                      :value="barsSpread" @input="barsSpread = onDecimal($event)">
                  </div>
                </div>
                <div class="form-group col-md-6">
                  <label for="metals-oms-spread">ОМС: спред</label>
                  <div class="input-unit" data-unit="%">
                    <input id="metals-oms-spread" type="text" class="form-control" inputmode="decimal"
                      :value="omsSpread" @input="omsSpread = onDecimal($event)">
                  </div>
                </div>
              </div>
              <div class="form-row">
                <div class="form-group col-md-6">
                  <label for="metals-fund-fee">БПИФ: комиссия</label>
                  <div class="input-unit" data-unit="%">
                    <input id="metals-fund-fee" type="text" class="form-control" inputmode="decimal"
                      :value="fundFee" @input="fundFee = onDecimal($event)">
                  </div>
                </div>
                <div class="form-group col-md-6">
                  <label for="metals-exchange-fee">Биржа: комиссия</label>
                  <div class="input-unit" data-unit="%">
                    <input id="metals-exchange-fee" type="text" class="form-control" inputmode="decimal"
                      :value="exchangeFee" @input="exchangeFee = onDecimal($event)">
                  </div>
                </div>
              </div>
              <small class="field-hint">Спреды и комиссии — допущения, проверяйте тарифы банка и
                брокера. НДС 20 % — только серебро (с 01.07.2024); золото, платина,
                палладий в слитках — без НДС.</small>
            </div>

            <div class="form-row" v-if="mode === 'deal'">
              <div class="form-group col-md-6">
                <label for="metal-buy-price">Цена покупки</label>
                <div class="input-unit" data-unit="₽/г">
                  <input id="metal-buy-price" type="text" class="form-control" inputmode="decimal"
                    :value="buyPrice" @input="buyPrice = onDecimal($event)">
                </div>
              </div>
              <div class="form-group col-md-6">
                <label for="metal-sell-price">Цена продажи</label>
                <div class="input-unit" data-unit="₽/г">
                  <input id="metal-sell-price" type="text" class="form-control" inputmode="decimal"
                    :value="sellPrice" @input="sellPrice = onDecimal($event)">
                </div>
              </div>
            </div>
            <small class="field-hint" v-if="mode === 'deal'">НДС: только серебро в слитках
              облагается 20 % с 01.07.2024; золото, платина и палладий — без НДС.
              Уточните у банка, включён ли налог в цену.</small>

            <div class="form-group">
              <label for="metal-hold-period">Период владения</label>
              <div class="input-unit" data-unit="мес">
                <input id="metal-hold-period" type="number" class="form-control" min="1"
                  v-model="holdPeriod">
              </div>
            </div>

            <div class="calc-checks">
              <div class="form-check">
                <input id="metal-has-docs" type="checkbox" v-model="hasDocs">
                <label for="metal-has-docs">Есть документы на покупку (иначе — вычет 250 000 ₽)</label>
              </div>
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
          <div v-if="channels" class="calc-hero">
            <span class="calc-hero-label">Выгоднее</span>
            <span class="calc-hero-value profit-positive">{{ channelLabel(channels.better) }}</span>
            <div class="calc-hero-metrics">
              <div class="calc-hero-metric">
                <span class="calc-hero-metric-label">Экономия ≈</span>
                <span class="calc-hero-metric-value">{{ formatNumber(channels.savingsRub) }} ₽</span>
              </div>
            </div>
          </div>
          <p v-else class="empty-state">
            <span class="empty-state-title">Сравнение ещё не выполнено</span>
            Укажите сумму и базовую цену (цена ЦБ — по «↻»).
          </p>

          <CompareBars v-if="channels" :items="channelBars" title="На руках при продаже по базовой цене" />

          <div v-if="channels" class="table-scroll">
            <table class="fx-table">
              <thead>
                <tr><th>Канал</th><th>Покупка</th><th>Продажа</th><th>Издержки</th><th>Безубыток</th><th>На руках</th></tr>
              </thead>
              <tbody>
                <tr v-for="c in channels.channels" :key="c.channel">
                  <td>{{ channelLabel(c.channel) }}</td>
                  <td>{{ formatRate(c.buyPrice) }}</td>
                  <td>{{ formatRate(c.sellPrice) }}</td>
                  <td>{{ formatNumber(Math.abs(c.net)) }} ₽
                    <span class="spread-pct">{{ pct(c.costPercent) }}</span></td>
                  <td>+{{ formatDecimal(c.breakEvenGrowthPercent) }} % до
                    {{ formatDecimal(c.breakEvenPrice) }} ₽/г</td>
                  <td>{{ formatNumber(c.proceeds) }} ₽</td>
                </tr>
              </tbody>
            </table>
          </div>
          <MetalsGliHurdleBar v-if="metal === 'Au' && channels" :channels="channels" />
          <p v-if="channels" class="field-hint">Экономия — разница между лучшим и худшим каналом
            при продаже по базовой цене. Спреды и комиссии — допущения.</p>
        </div>
        <div class="result" v-else>
          <p v-if="error" class="form-error" role="alert">{{ error }}</p>

          <div v-if="result" class="calc-hero">
            <span class="calc-hero-label">Чистая прибыль</span>
            <span class="calc-hero-value"
              :class="result.profit >= 0 ? 'profit-positive' : 'profit-negative'">
              {{ signed(result.profit) }}
            </span>
            <div class="calc-hero-metrics">
              <div class="calc-hero-metric">
                <span class="calc-hero-metric-label">Итого на руках</span>
                <span class="calc-hero-metric-value">{{ money(result.finalAmount) }}</span>
              </div>
              <div class="calc-hero-metric">
                <span class="calc-hero-metric-label">Доходность годовых</span>
                <span class="calc-hero-metric-value">{{ pct(result.yearlyYield) }}</span>
              </div>
              <div class="calc-hero-metric">
                <span class="calc-hero-metric-label">НДФЛ</span>
                <span class="calc-hero-metric-value">
                  {{ result.tax.isExempt ? "0 ₽ (освобождено)" : money(result.tax.taxAmount) }}</span>
              </div>
            </div>
          </div>

          <p v-else-if="!error" class="empty-state">
            <span class="empty-state-title">Расчёт ещё не выполнен</span>
            Заполните параметры слева, чтобы увидеть расчёт.
          </p>

          <dl v-if="result" class="calc-kv-list">
            <div v-for="row in dealRows" :key="row.term" class="calc-kv-row"
              :class="{ 'calc-kv-strong': row.strong }">
              <dt>{{ row.term }}</dt>
              <dd :class="row.strong ? 'profit-positive' : ''">{{ row.value }}</dd>
            </div>
          </dl>
        </div>
      </div>
    </div>
  </div>
</template>
