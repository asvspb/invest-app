function setActiveTab(tabId: string): void {
  document.querySelectorAll<HTMLElement>(".tab-btn").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.tab === tabId);
  });
  document.querySelectorAll<HTMLElement>(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.tab === tabId);
  });
  document.dispatchEvent(new CustomEvent("tab:changed", { detail: { tab: tabId } }));
}

/** Programmatic tab switch (used by the calculator-to-ladder handoff). */
export function activateTab(tabId: string): void {
  setActiveTab(tabId);
}

export function initTabs(): void {
  const tabs = document.querySelectorAll<HTMLButtonElement>(".tab-btn");
  const panels = document.querySelectorAll<HTMLElement>(".tab-panel");

  if (!tabs.length || !panels.length) return;

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.dataset.tab;
      if (target) setActiveTab(target);
    });
  });
}
