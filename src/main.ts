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
  mountVueApp,
} from "./app/mount";
import { initAdvisor } from "./calculators/advisor";
import { init } from "./init";
import { initActions } from "./ui/actions";
import { initTabs } from "./ui/tabs";
import { initTheme } from "./ui/theme";

function bootstrap(): void {
  init();
  mountBankCalculator();
  mountRetailCalculator();
  mountCurrencyCalculator();
  mountMetalsCalculator();
  initActions();
  initTabs();
  initTheme();
  initAdvisor();
  mountVueApp();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", bootstrap);
} else {
  bootstrap();
}
