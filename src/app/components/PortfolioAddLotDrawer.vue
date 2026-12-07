<script setup lang="ts">
import { reactive, ref, watch } from "vue";
import { ASSET_CLASSES, ASSET_ORDER } from "@shared/advisor-portfolio";
import type { NewLot } from "../usePortfolio";
import AppDrawer from "./ui/AppDrawer.vue";

const props = defineProps<{
  open: boolean;
  busy: boolean;
  errorText: string;
  submitLot: (payload: NewLot) => Promise<boolean>;
}>();

const emit = defineEmits<{
  close: [];
  added: [];
}>();

const ACCOUNT_TYPES = ["IIS3", "BROKER", "DEPOSIT"] as const;
const today = new Date().toISOString().slice(0, 10);

const form = reactive<NewLot>({
  accountType: "IIS3",
  assetClass: "ofz_pd_ladder",
  secid: "",
  title: "",
  quantity: 1,
  avgBuyPrice: 0,
  buyDate: today,
  maturityDate: null,
});

function resetForm(): void {
  form.accountType = "IIS3";
  form.assetClass = "ofz_pd_ladder";
  form.secid = "";
  form.title = "";
  form.quantity = 1;
  form.avgBuyPrice = 0;
  form.buyDate = today;
  form.maturityDate = null;
}

async function handleSubmit(): Promise<void> {
  const payload: NewLot = {
    ...form,
    secid: form.secid.trim(),
    title: form.title.trim(),
    maturityDate: form.maturityDate?.trim() ? form.maturityDate.trim() : null,
  };
  const ok = await props.submitLot(payload);
  if (ok === true) {
    resetForm();
    emit("added");
    emit("close");
  }
}

watch(
  () => props.open,
  (open) => {
    if (open) resetForm();
  },
);

function onMaturityChange(event: Event): void {
  form.maturityDate = (event.target as HTMLInputElement).value || null;
}
</script>

<template>
  <AppDrawer :open="props.open" title="Новый лот" subtitle="Позиция попадёт в политику и переоценку"
    @close="emit('close')">
    <form id="pf-add-lot-form" @submit.prevent="handleSubmit">
      <div class="form-row">
        <div class="form-group col-md-6">
          <label for="pf-account">Счёт</label>
          <select id="pf-account" class="form-control form-select" v-model="form.accountType">
            <option v-for="account in ACCOUNT_TYPES" :key="account" :value="account">{{ account }}</option>
          </select>
        </div>
        <div class="form-group col-md-6">
          <label for="pf-class">Класс актива</label>
          <select id="pf-class" class="form-control form-select" v-model="form.assetClass">
            <option v-for="id in ASSET_ORDER" :key="id" :value="id">{{ ASSET_CLASSES[id].nameRu }}</option>
          </select>
        </div>
      </div>
      <div class="form-row">
        <div class="form-group col-md-6">
          <label for="pf-secid">Тикер / ISIN</label>
          <input id="pf-secid" class="form-control" type="text" v-model="form.secid">
        </div>
        <div class="form-group col-md-6">
          <label for="pf-title">Название</label>
          <input id="pf-title" class="form-control" type="text" v-model="form.title">
        </div>
      </div>
      <div class="form-row">
        <div class="form-group col-md-6">
          <label for="pf-qty">Количество</label>
          <input id="pf-qty" class="form-control" type="number" min="0" step="any" v-model.number="form.quantity">
        </div>
        <div class="form-group col-md-6">
          <label for="pf-price">Цена покупки (₽)</label>
          <input id="pf-price" class="form-control" type="number" min="0" step="any" v-model.number="form.avgBuyPrice">
        </div>
      </div>
      <div class="form-row">
        <div class="form-group col-md-6">
          <label for="pf-date">Дата покупки</label>
          <input id="pf-date" class="form-control" type="date" v-model="form.buyDate">
        </div>
        <div class="form-group col-md-6">
          <label for="pf-maturity">Погашение (необязательно)</label>
          <input id="pf-maturity" class="form-control" type="date"
            :value="form.maturityDate ?? ''" @change="onMaturityChange">
        </div>
      </div>
      <p v-if="errorText" class="form-error" role="alert">{{ errorText }}</p>
    </form>
    <template #footer>
      <button type="button" class="btn btn-secondary" @click="emit('close')">Отмена</button>
      <button type="submit" class="btn btn-primary" form="pf-add-lot-form" :disabled="busy">
        {{ busy ? "Добавление…" : "Добавить лот" }}
      </button>
    </template>
  </AppDrawer>
</template>
