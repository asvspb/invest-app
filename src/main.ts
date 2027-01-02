import "./styles/tokens.css";
import "./styles/chart-settings.css";
import "./styles/base.css";
import "./styles/layout.css";
import "./styles/sidebar.css";
import "./styles/forms.css";
import "./styles/components.css";
import "./styles/calculators.css";
import "./styles/sector-traffic.css";
import "./styles/modal.css";
import "./styles/advisor.css";
import "./styles/advisor-iis3.css";
import "./styles/bond-history.css";
import "./styles/gates.css";
import "./styles/portfolio.css";
import "./styles/sandbox.css";
import "./styles/sandbox-report.css";
import "./styles/key-rate-forecast.css";
import "./styles/screener.css";
import "./styles/bpif-history.css";
import "./styles/chart-workspace.css";
import "./styles/chart-drawings.css";
import "./styles/chart-indicators.css";
import "./styles/chart-backtest.css";
import "./styles/chart-feed-state.css";
import "./styles/chart-volume-profile.css";
import "./styles/ui-polish.css";
import "./styles/market-breadth.css";
import "./styles/market-valuation.css";
import "./styles/rmli-panel.css";
import "./styles/gli-panel.css";
import "./styles/event-calendar.css";

import {
  mountAdvisorCalculator,
  mountBankCalculator,
  mountBondsCalculator,
  mountCurrencyCalculator,
  mountChartView,
  mountForecastBook,
  mountMarketDashboard,
  mountPortfolioView,
  mountScreenerView,
  mountMetalsCalculator,
  mountRealestateCalculator,
  mountRetailCalculator,
  mountSessionAuth,
  mountToastHost,
} from "./app/mount";
import { initTabs } from "./ui/tabs";
import { initTheme } from "./ui/theme";
import { DEFAULT_CHART_TICKER, openChartTicker } from "./app/components/chart-initial-ticker";

/** Клик по бренду iCalc: главная страница — «График» с золотом. */
function initBrandHome(): void {
  document.querySelector('[data-shell="brand"]')?.addEventListener("click", () => {
    openChartTicker(DEFAULT_CHART_TICKER);
  });
}

function bootstrap(): void {
  mountToastHost();
  // Вкладки активируются ПЕРВЫМИ: отложенные маунты (график, рейтинг) решают по
  // `.tab-panel.active`, а не только по событию `tab:changed` — прямой вход по
  // /#chart не должен зависеть от порядка регистрации слушателей (TD-54).
  initTabs();
  initBrandHome();
  mountBankCalculator();
  mountBondsCalculator();
  mountRetailCalculator();
  mountCurrencyCalculator();
  mountMetalsCalculator();
  mountRealestateCalculator();
  mountAdvisorCalculator();
  mountMarketDashboard();
  mountPortfolioView();
  mountForecastBook();
  mountSessionAuth();
  mountChartView();
  mountScreenerView();
  initTheme();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}
