import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/layout.css";
import "./styles/components.css";
import "./styles/calculators.css";
import "./styles/modal.css";
import "./styles/advisor.css";

import {
  mountBankCalculator,
  mountCurrencyCalculator,
  mountMetalsCalculator,
  mountRetailCalculator,
} from "./app/mount";
import { initAdvisor } from "./calculators/advisor";
import { fetchCbrRate } from "./cbr";
import { initActions } from "./ui/actions";
import { initTabs } from "./ui/tabs";
import { initTheme } from "./ui/theme";

function bootstrap(): void {
  mountBankCalculator();
  mountRetailCalculator();
  mountCurrencyCalculator();
  mountMetalsCalculator();
  initActions();
  initTabs();
  initTheme();
  initAdvisor();
  // Background key-rate fetch for the advisor (was init.ts); silent on failure.
  void fetchCbrRate();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}
