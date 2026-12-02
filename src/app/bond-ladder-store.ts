/**
 * @fileoverview Singleton store shared by the #bonds-root and #ladder-root Vue apps.
 * In-memory only: stale prices and schedules must not survive a reload.
 */

import { ref } from "vue";
import type { BondIssDetails } from "@shared/types";

export interface ManualRungDraft {
  id: string;
  bond: BondIssDetails;
  quantity: number;
  buyPricePercent: number;
  buyNkd: number;
  buyDate: string;
  commissionPercent: number;
}

const manualRungs = ref<ManualRungDraft[]>([]);
let counter = 0;

// shortcut: TD-21 — in-memory only, manual rungs reset on page reload

export function nextManualId(): string {
  counter += 1;
  return `MANUAL-${counter}`;
}

export function useBondLadderStore() {
  function upsertManualRung(draft: ManualRungDraft): "added" | "updated" {
    const index = manualRungs.value.findIndex((item) => item.id === draft.id);
    if (index >= 0) {
      manualRungs.value = manualRungs.value.map((item, i) => (i === index ? draft : item));
      return "updated";
    }
    manualRungs.value = [...manualRungs.value, draft];
    return "added";
  }

  function removeManualRung(id: string): void {
    manualRungs.value = manualRungs.value.filter((item) => item.id !== id);
  }

  function clearManualRungs(): void {
    manualRungs.value = [];
  }

  return { manualRungs, upsertManualRung, removeManualRung, clearManualRungs };
}
