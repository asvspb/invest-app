import { resolveHashTarget } from "./tab-hash";

const STORAGE_COLLAPSED_KEY = "icalc:sidebar-collapsed";
const DESKTOP_MEDIA = "(min-width: 1024px)";
const FALLBACK_DEFAULT_TAB = "chart";

let currentTab = "";
let defaultTab = FALLBACK_DEFAULT_TAB;
let pendingSubtab: { tab: string; subtab: string } | null = null;

function collectValidTabs(): Set<string> {
  const tabs = new Set<string>();
  document.querySelectorAll<HTMLElement>(".nav-item").forEach((el) => {
    if (el.dataset.tab) tabs.add(el.dataset.tab);
  });
  return tabs;
}

/** Под-вкладка для следующего маунта (например, «Лестница» внутри «Облигаций»). */
export function consumeTabSubtab(tabId: string): string | null {
  if (pendingSubtab?.tab !== tabId) return null;
  const subtab = pendingSubtab.subtab;
  pendingSubtab = null;
  return subtab;
}

function findNavItem(tabId: string): HTMLElement | null {
  const items = document.querySelectorAll<HTMLElement>(".nav-item");
  return Array.from(items).find((el) => el.dataset.tab === tabId) ?? null;
}

function updateBreadcrumb(target: HTMLElement | null): void {
  const groupEl = document.querySelector<HTMLElement>('[data-shell="breadcrumb-group"]');
  const titleEl = document.querySelector<HTMLElement>('[data-shell="breadcrumb-title"]');
  if (groupEl) groupEl.textContent = target?.dataset.groupLabel ?? "";
  if (titleEl) {
    titleEl.textContent = target?.dataset.title ?? target?.textContent?.trim() ?? "";
  }
}

function setActiveTab(tabId: string, syncHash = false, subtab?: string): void {
  const target = findNavItem(tabId);
  if (!target) return;
  if (subtab) pendingSubtab = { tab: tabId, subtab };
  document.querySelectorAll<HTMLElement>(".nav-item").forEach((item) => {
    const isActive = item.dataset.tab === tabId;
    item.classList.toggle("active", isActive);
    item.setAttribute("aria-selected", String(isActive));
    item.tabIndex = isActive ? 0 : -1;
  });
  document.querySelectorAll<HTMLElement>(".tab-panel").forEach((panel) => {
    const isActive = panel.dataset.tab === tabId;
    panel.classList.toggle("active", isActive);
    panel.hidden = !isActive;
  });
  updateBreadcrumb(target);
  if (currentTab !== tabId || Boolean(subtab)) {
    currentTab = tabId;
    document.dispatchEvent(new CustomEvent("tab:changed", { detail: { tab: tabId, subtab } }));
  }
  if (syncHash && window.location.hash !== `#${tabId}`) {
    window.location.hash = tabId;
  }
}

/** Programmatic tab switch; алиасы вроде #ladder → bonds/ladder. */
export function activateTab(tabId: string): void {
  const resolved = resolveHashTarget(tabId, collectValidTabs());
  if (!resolved) return;
  setActiveTab(resolved.tab, true, resolved.subtab);
  closeDrawer(false);
}

/** Разрешить hash (включая алиасы) и применить вкладку; редирект мягко нормализует URL. */
function applyHash(rawHash: string): void {
  const resolved = resolveHashTarget(rawHash, collectValidTabs());
  if (resolved?.redirected) {
    setActiveTab(resolved.tab, false, resolved.subtab);
    window.history.replaceState(null, "", `#${resolved.tab}`);
    return;
  }
  const next = resolved?.tab ?? defaultTab;
  if (next !== currentTab) setActiveTab(next, false);
}

/** Keyboard nav inside role="tablist" (WAI-ARIA Tabs pattern, vertical). */
function onNavKeydown(event: Event): void {
  const key = (event as KeyboardEvent).key;
  const items = Array.from(document.querySelectorAll<HTMLElement>(".nav-item"));
  if (!items.length) return;
  const activeIndex = items.findIndex((el) => el.classList.contains("active"));
  let nextIndex = -1;
  if (key === "ArrowDown") nextIndex = (activeIndex + 1) % items.length;
  else if (key === "ArrowUp") nextIndex = (activeIndex - 1 + items.length) % items.length;
  else if (key === "Home") nextIndex = 0;
  else if (key === "End") nextIndex = items.length - 1;
  else return;
  event.preventDefault();
  const next = items[nextIndex];
  if (!next?.dataset.tab) return;
  next.focus();
  setActiveTab(next.dataset.tab, true);
}

/* ---------- Sidebar collapse (desktop) ---------- */

function isCollapsed(): boolean {
  return document.querySelector(".app-shell")?.classList.contains("sidebar-collapsed") ?? false;
}

function applyCollapse(collapsed: boolean): void {
  const shell = document.querySelector<HTMLElement>(".app-shell");
  const btn = document.querySelector<HTMLButtonElement>('[data-shell="collapse"]');
  shell?.classList.toggle("sidebar-collapsed", collapsed);
  btn?.setAttribute("aria-expanded", String(!collapsed));
  btn?.setAttribute("aria-label", collapsed ? "Развернуть боковую панель" : "Свернуть боковую панель");
}

function initCollapse(): void {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(STORAGE_COLLAPSED_KEY);
  } catch {
    stored = null;
  }
  if (stored === "1") applyCollapse(true);
  document.querySelector('[data-shell="collapse"]')?.addEventListener("click", () => {
    const next = !isCollapsed();
    applyCollapse(next);
    try {
      localStorage.setItem(STORAGE_COLLAPSED_KEY, next ? "1" : "0");
    } catch {
      /* storage disabled — collapse still works for this page load */
    }
  });
}

/* ---------- Mobile drawer (< 1024px) ---------- */

function closeDrawer(restoreFocus = true): void {
  document.querySelector(".app-shell")?.classList.remove("drawer-open");
  const backdrop = document.querySelector<HTMLElement>('[data-shell="backdrop"]');
  if (backdrop) backdrop.hidden = true;
  document.querySelector('[data-shell="drawer-open"]')?.setAttribute("aria-expanded", "false");
  document.body.style.overflow = "";
  if (restoreFocus) document.querySelector<HTMLElement>('[data-shell="drawer-open"]')?.focus();
}

function openDrawer(): void {
  document.querySelector(".app-shell")?.classList.add("drawer-open");
  const backdrop = document.querySelector<HTMLElement>('[data-shell="backdrop"]');
  if (backdrop) backdrop.hidden = false;
  document.querySelector('[data-shell="drawer-open"]')?.setAttribute("aria-expanded", "true");
  document.body.style.overflow = "hidden";
  document.querySelector<HTMLElement>('[data-shell="drawer-close"]')?.focus();
}

function initDrawer(): void {
  document.querySelector('[data-shell="drawer-open"]')?.addEventListener("click", openDrawer);
  document.querySelector('[data-shell="drawer-close"]')?.addEventListener("click", () => closeDrawer());
  document.querySelector('[data-shell="backdrop"]')?.addEventListener("click", () => closeDrawer());
  const onKeydown = (event: Event): void => {
    const isEscape = (event as KeyboardEvent).key === "Escape";
    if (isEscape && document.querySelector(".app-shell")?.classList.contains("drawer-open")) {
      closeDrawer();
    }
  };
  document.addEventListener("keydown", onKeydown);
  window.matchMedia(DESKTOP_MEDIA).addEventListener("change", (event) => {
    if (event.matches) closeDrawer(false);
  });
}

export function initTabs(): void {
  const navItems = document.querySelectorAll<HTMLButtonElement>(".nav-item");
  const panels = document.querySelectorAll<HTMLElement>(".tab-panel");
  if (!navItems.length || !panels.length) return;

  navItems.forEach((item) => {
    item.addEventListener("click", () => {
      const target = item.dataset.tab;
      if (target) {
        setActiveTab(target, true);
        closeDrawer(false);
      }
    });
  });

  document.querySelector(".sidebar-nav")?.addEventListener("keydown", onNavKeydown);

  defaultTab = document.querySelector<HTMLElement>(".nav-item.active")?.dataset.tab ?? FALLBACK_DEFAULT_TAB;
  applyHash(window.location.hash);
  window.addEventListener("hashchange", () => applyHash(window.location.hash));

  initCollapse();
  initDrawer();
}
