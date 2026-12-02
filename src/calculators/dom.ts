/**
 * @fileoverview DOM lookups shared by calculator modules.
 * Missing ids throw on purpose — no silent null (AGENTS.md §6.3).
 */

export function byId(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`[calc] missing element #${id}`);
  return el;
}

export function byInput(id: string): HTMLInputElement {
  const el = document.getElementById(id);
  if (!(el instanceof HTMLInputElement)) throw new Error(`[calc] #${id} is not an input`);
  return el;
}

export function bySelect(id: string): HTMLSelectElement {
  const el = document.getElementById(id);
  if (!(el instanceof HTMLSelectElement)) throw new Error(`[calc] #${id} is not a select`);
  return el;
}
