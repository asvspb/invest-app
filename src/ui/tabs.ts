function setActiveTab(tabId: string): void {
  const target = document.querySelector<HTMLElement>(`.tab-btn[data-tab="${tabId}"]`);
  const group = target?.dataset.group ?? "";
  document.querySelectorAll<HTMLElement>(".group-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.group === group);
  });
  document.querySelectorAll<HTMLElement>(".tab-btn").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.tab === tabId);
    tab.classList.toggle("shown", tab.dataset.group === group);
  });
  document.querySelectorAll<HTMLElement>(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.tab === tabId);
  });
  document.dispatchEvent(new CustomEvent("tab:changed", { detail: { tab: tabId } }));
}

/** First visible tab of a group (DOM order). */
function firstTabOfGroup(groupId: string): string | null {
  const tab = document.querySelector<HTMLElement>(`.tab-btn[data-group="${groupId}"]`);
  return tab?.dataset.tab ?? null;
}

/** Programmatic tab switch (used by the calculator-to-ladder handoff). */
export function activateTab(tabId: string): void {
  setActiveTab(tabId);
}

export function initTabs(): void {
  const tabs = document.querySelectorAll<HTMLButtonElement>(".tab-btn");
  const panels = document.querySelectorAll<HTMLElement>(".tab-panel");

  if (!tabs.length || !panels.length) return;

  document.querySelectorAll<HTMLButtonElement>(".group-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const groupId = btn.dataset.group;
      const first = groupId ? firstTabOfGroup(groupId) : null;
      if (first) setActiveTab(first);
    });
  });

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.dataset.tab;
      if (target) setActiveTab(target);
    });
  });

  // Sync group visibility with the tab marked active in HTML (default: bank).
  const initial = document.querySelector<HTMLElement>(".tab-btn.active");
  if (initial?.dataset.tab) setActiveTab(initial.dataset.tab);
}
