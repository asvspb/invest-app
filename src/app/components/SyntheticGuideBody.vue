<script setup lang="ts">
import type { SyntheticGuide } from "@shared/synthetic-guide";

const props = defineProps<{
  guide: SyntheticGuide;
  formulaText?: string;
  legs?: readonly string[];
  unitHint?: string;
}>();

const UI_TEXT = {
  upSymbol: "↑",
  downSymbol: "↓",
  flatSymbol: "→",
  caveatLabel: "Важно:",
  legsLabel: "Ноги",
  formulaLabel: "Формула",
  unitLabel: "Единица",
} as const;

const hasMeta = props.formulaText !== undefined || props.legs !== undefined || props.unitHint !== undefined;
</script>

<template>
  <div class="syn-guide" data-testid="synthetic-guide-body">
    <p class="syn-guide-summary">{{ guide.summary }}</p>
    <div v-if="hasMeta" class="syn-guide-meta">
      <span v-if="formulaText" class="mono">{{ UI_TEXT.formulaLabel }}: {{ formulaText }}</span>
      <span v-if="legs">{{ UI_TEXT.legsLabel}}: {{ legs.join(" + ") }}</span>
      <span v-if="unitHint">{{ UI_TEXT.unitLabel }}: {{ unitHint }}</span>
    </div>
    <section class="syn-guide-section">
      <div class="syn-guide-dir">{{ UI_TEXT.upSymbol }} {{ guide.upHeading }}</div>
      <ul class="syn-guide-list">
        <li v-for="item in guide.up" :key="item.title">
          <strong>{{ item.title }}:</strong> {{ item.text }}
        </li>
      </ul>
    </section>
    <section class="syn-guide-section">
      <div class="syn-guide-dir">{{ UI_TEXT.downSymbol }} {{ guide.downHeading }}</div>
      <ul class="syn-guide-list">
        <li v-for="item in guide.down" :key="item.title">
          <strong>{{ item.title }}:</strong> {{ item.text }}
        </li>
      </ul>
    </section>
    <section class="syn-guide-section">
      <div class="syn-guide-dir">{{ UI_TEXT.flatSymbol }} {{ guide.flatHeading }}</div>
      <ul class="syn-guide-list">
        <li v-for="item in guide.flat" :key="item.title">
          <strong>{{ item.title }}:</strong> {{ item.text }}
        </li>
      </ul>
    </section>
    <p v-if="guide.caveat" class="syn-guide-caveat">
      <strong>{{ UI_TEXT.caveatLabel }}</strong> {{ guide.caveat }}
    </p>
  </div>
</template>
