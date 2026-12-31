/**
 * @fileoverview Чистое разрешение hash-адреса вкладки (без DOM): алиасы удалённых
 * вкладок → действующая вкладка + под-вкладка. Например, старый `#ladder`
 * открывает «Облигации» сразу на «Лестнице».
 */

export interface TabTarget {
  tab: string;
  subtab?: string;
  redirected: boolean;
}

const TAB_ALIASES: Readonly<Record<string, { tab: string; subtab: string }>> = {
  ladder: { tab: "bonds", subtab: "ladder" },
  rmli: { tab: "market", subtab: "rmli" },
  gli: { tab: "metals", subtab: "gli" },
};

export function resolveHashTarget(rawHash: string, validTabs: ReadonlySet<string>): TabTarget | null {
  const clean = rawHash.replace(/^#/, "").trim();
  if (!clean) return null;
  if (validTabs.has(clean)) return { tab: clean, redirected: false };
  const alias = TAB_ALIASES[clean];
  if (alias && validTabs.has(alias.tab)) return { tab: alias.tab, subtab: alias.subtab, redirected: true };
  return null;
}

/** Заголовок страницы: "<Раздел> — iCalc" (пустой раздел → "iCalc"). */
export function formatPageTitle(title: string): string {
  const clean = title.replace(/\s+/g, " ").trim();
  return clean ? `${clean} — iCalc` : "iCalc";
}
