<script setup lang="ts">
import { ref, watch } from "vue";
import { ASSET_CLASSES, ASSET_ORDER } from "@shared/advisor-portfolio";
import type { BondIssDetails } from "@shared/bond-moex";
import { assetClassForSecid, postLot } from "./portfolio-handoff";

const props = defineProps<{
  bond: BondIssDetails;
  quantity: number;
  pricePercent: number;
  buyDate: string;
}>();

const account = ref("IIS3");
const assetClass = ref(assetClassForSecid(props.bond.secid));
watch(() => props.bond.secid, (secid) => {
  assetClass.value = assetClassForSecid(secid);
});
const message = ref("");
const busy = ref(false);

async function submit(): Promise<void> {
  if (!Number.isFinite(props.quantity) || props.quantity <= 0) {
    message.value = "Укажите количество";
    return;
  }
  const percent = Number.isFinite(props.pricePercent) && props.pricePercent > 0
    ? props.pricePercent
    : (props.bond.pricePercent ?? 100);
  busy.value = true;
  const response = await postLot({
    accountType: account.value,
    assetClass: assetClass.value,
    secid: props.bond.secid,
    title: props.bond.shortName,
    quantity: props.quantity,
    avgBuyPrice: Math.round(props.bond.faceValue * percent) / 100,
    buyDate: props.buyDate,
    maturityDate: props.bond.matDate,
    offerDate: props.bond.offerDate,
  });
  message.value = response.ok ? "Лот добавлен в портфель" : response.error ?? "Не удалось добавить лот";
  busy.value = false;
}
</script>

<template>
  <div class="form-group">
    <label for="bond-portfolio-account">Счёт для портфеля</label>
    <div class="input-with-btn">
      <select id="bond-portfolio-account" class="form-control" v-model="account">
        <option value="IIS3">ИИС-3</option>
        <option value="BROKER">Брокерский</option>
      </select>
      <select id="bond-portfolio-class" class="form-control" v-model="assetClass">
        <option v-for="id in ASSET_ORDER" :key="id" :value="id">{{ ASSET_CLASSES[id].nameRu }}</option>
      </select>
      <button type="button" class="btn btn-secondary" :disabled="busy" @click="submit">
        В портфель
      </button>
    </div>
    <small v-if="message" class="field-hint">{{ message }}</small>
  </div>
</template>
