import { createApp } from "vue";
import ToastHost from "./components/ui/ToastHost.vue";
import BankCalculator from "./components/BankCalculator.vue";
import BondCalculator from "./components/BondCalculator.vue";
import BondLadder from "./components/BondLadder.vue";
import RetailCalculator from "./components/RetailCalculator.vue";
import CurrencyCalculator from "./components/CurrencyCalculator.vue";
import MetalsCalculator from "./components/MetalsCalculator.vue";
import RealestateCalculator from "./components/RealestateCalculator.vue";
import AdvisorCalculator from "./components/AdvisorCalculator.vue";
import MarketDashboard from "./components/MarketDashboard.vue";
import ForecastBook from "./components/ForecastBook.vue";
import PortfolioView from "./components/PortfolioView.vue";
import SessionAuthControl from "./components/SessionAuthControl.vue";

/** Stage 2: bank calculator is fully Vue-owned inside its tab panel. */
export function mountBankCalculator(): void {
  const el = document.getElementById("bank-root");
  if (!el) throw new Error("[vue] missing #bank-root");
  createApp(BankCalculator).mount(el);
}

/** Bond calculator is fully Vue-owned inside its tab panel. */
export function mountBondsCalculator(): void {
  const el = document.getElementById("bonds-root");
  if (!el) throw new Error("[vue] missing #bonds-root");
  createApp(BondCalculator).mount(el);
}

/** Bond ladder constructor is fully Vue-owned inside its tab panel. */
export function mountBondLadder(): void {
  const el = document.getElementById("ladder-root");
  if (!el) throw new Error("[vue] missing #ladder-root");
  createApp(BondLadder).mount(el);
}

/** Stage 3: retail calculator is fully Vue-owned inside its tab panel. */
export function mountRetailCalculator(): void {
  const el = document.getElementById("retail-root");
  if (!el) throw new Error("[vue] missing #retail-root");
  createApp(RetailCalculator).mount(el);
}

/** Stage 4: currency calculator is fully Vue-owned inside its tab panel. */
export function mountCurrencyCalculator(): void {
  const el = document.getElementById("currency-root");
  if (!el) throw new Error("[vue] missing #currency-root");
  createApp(CurrencyCalculator).mount(el);
}

/** Stage 5: metals calculator is fully Vue-owned inside its tab panel. */
export function mountMetalsCalculator(): void {
  const el = document.getElementById("metals-root");
  if (!el) throw new Error("[vue] missing #metals-root");
  createApp(MetalsCalculator).mount(el);
}

/** Real-estate calculator is fully Vue-owned inside its tab panel. */
export function mountRealestateCalculator(): void {
  const el = document.getElementById("realestate-root");
  if (!el) throw new Error("[vue] missing #realestate-root");
  createApp(RealestateCalculator).mount(el);
}

/** Advisor tab is fully Vue-owned inside its tab panel. */
export function mountAdvisorCalculator(): void {
  const el = document.getElementById("advisor-root");
  if (!el) throw new Error("[vue] missing #advisor-root");
  createApp(AdvisorCalculator).mount(el);
}

/** Stage 4a: market snapshot tab (key rate, CBR/MOEX rates, metals). */
export function mountMarketDashboard(): void {
  const el = document.getElementById("market-root");
  if (!el) throw new Error("[vue] missing #market-root");
  createApp(MarketDashboard).mount(el);
}

/** Forecast book tab (UI over /api/fc/*). */
export function mountForecastBook(): void {
  const el = document.getElementById("book-root");
  if (!el) throw new Error("[vue] missing #book-root");
  createApp(ForecastBook).mount(el);
}

/** Portfolio ledger tab (policies, lots, transactions, drift). */
export function mountPortfolioView(): void {
  const el = document.getElementById("portfolio-root");
  if (!el) throw new Error("[vue] missing #portfolio-root");
  createApp(PortfolioView).mount(el);
}

/** Chart tab: deferred mount — lightweight-charts loads only on first open. */
let chartMounted = false;

function mountChart(): void {
  if (chartMounted) return;
  const el = document.getElementById("chart-root");
  if (!el) throw new Error("[vue] missing #chart-root");
  chartMounted = true;
  void import("./components/ChartView.vue")
    .then(({ default: ChartView }) => {
      createApp(ChartView).mount(el);
    })
    .catch((err: unknown) => {
      chartMounted = false;
      console.error("[vue] chart chunk failed:", err);
      el.textContent = "Не удалось загрузить модуль графика";
    });
}

export function mountChartView(): void {
  const panel = document.querySelector<HTMLElement>('.tab-panel[data-tab="chart"]');
  if (panel?.classList.contains("active")) {
    mountChart();
    return;
  }
  const onTabChanged = (event: Event): void => {
    const detail = (event as CustomEvent<{ tab?: string }>).detail;
    if (detail?.tab === "chart") {
      document.removeEventListener("tab:changed", onTabChanged);
      mountChart();
    }
  };
  document.addEventListener("tab:changed", onTabChanged);
}

let screenerMounted = false;

function mountScreener(): void {
  if (screenerMounted) return;
  const el = document.getElementById("screener-root");
  if (!el) throw new Error("[vue] missing #screener-root");
  screenerMounted = true;
  void import("./components/ScreenerView.vue")
    .then(({ default: ScreenerView }) => {
      createApp(ScreenerView).mount(el);
    })
    .catch((err: unknown) => {
      screenerMounted = false;
      console.error("[vue] screener chunk failed:", err);
      el.textContent = "Не удалось загрузить модуль рейтинга";
    });
}

export function mountScreenerView(): void {
  const panel = document.querySelector<HTMLElement>('.tab-panel[data-tab="screener"]');
  if (panel?.classList.contains("active")) {
    mountScreener();
    return;
  }
  const onTabChanged = (event: Event): void => {
    const detail = (event as CustomEvent<{ tab?: string }>).detail;
    if (detail?.tab === "screener") {
      document.removeEventListener("tab:changed", onTabChanged);
      mountScreener();
    }
  };
  document.addEventListener("tab:changed", onTabChanged);
}

/** Header widget: DATA_TOKEN → HttpOnly session (spec-write-session.md part 4). */
export function mountSessionAuth(): void {
  const el = document.getElementById("auth-root");
  if (!el) throw new Error("[vue] missing #auth-root");
  createApp(SessionAuthControl).mount(el);
}

/** Stage 5B: toast host; #toast-root is created programmatically (index.html untouched). */
export function mountToastHost(): void {
  let root = document.getElementById("toast-root");
  if (!root) {
    root = document.createElement("div");
    root.id = "toast-root";
    document.body.appendChild(root);
  }
  if (root.childElementCount > 0) return;
  createApp(ToastHost).mount(root);
}
