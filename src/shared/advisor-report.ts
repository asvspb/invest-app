/**
 * @fileoverview Канонический отчёт режима A (§16 методики v4).
 * Портировано из finGuard/reportHelpers (formatReportModeA) с исправлением:
 * верифицируемые факты берутся ПАРАМЕТРАМИ (ключевая ставка — из live-инпута),
 * а не зашиты устаревшими константами (у finGuard было 19% при факте 14%).
 * Pure string builder — no DOM.
 */

import type {
  AdvisorInputs,
  AdvisorProjectionResult,
  AdvisorTaxResult,
  Allocation,
  PortfolioSummary,
  StopBinding,
  YieldCeilingResult,
} from "./advisor-types";
import { ADVISOR_DISCLAIMER_RU, ASSET_CLASSES, ASSET_ORDER, PRIORITY_CHAIN_RU } from "./advisor-portfolio";
import { IIS3_DEADLINE_RU, IIS3_MIN_YEARS } from "./advisor-tax";

const rub = (v: number): string => `${Math.round(v).toLocaleString("ru-RU")} ₽`;

function formatTaxSectionLines(
  tax: AdvisorTaxResult,
  projection?: AdvisorProjectionResult | null,
): string[] {
  const out = [
    "4. НАЛОГОВЫЙ СЛОЙ (§10):",
    `Версия правил: ${tax.taxRulesVersionRu}`,
    `- Доход ${rub(tax.grossIncomeRub)}, база ${rub(tax.taxableBaseRub)}, НДФЛ ${rub(tax.taxAmountRub)}`,
    `- Чистая доходность: ${tax.netYieldPercent}% годовых`,
    `- Реальная чистая доходность: ${tax.realNetYieldPercent}% годовых`
      + ` (при ИПЦ ${tax.inflationAssumptionPercent}% [модель]).`,
    `- ЛДВ: классов-кандидатов ${tax.ldvEligibleClasses} (3 млн ₽/год владения; право после 3 лет с даты покупки — порог, до отметки 0 ₽)`,
  ];
  const minYears = tax.iisMinYears ?? IIS3_MIN_YEARS;
  const openNote = tax.iisOpenYear ? `открытие в ${tax.iisOpenYear}` : `открытие до ${IIS3_DEADLINE_RU}`;
  out.push(`- ИИС-3: ${openNote} на ${minYears} лет (льгота с ${tax.iisUnlockYear ?? 2031}), освобождение до 30 млн ₽`);
  if (tax.iisWarningRu) out.push(`- ⚠️ ${tax.iisWarningRu}`);
  if (projection) {
    const p = projection.pointHorizon;
    out.push(
      `- Проекция капитала (${p.years} г., режим ${projection.mode}, сдвиг ${projection.yieldShiftPp} п.п.): `
      + `${rub(p.finalCapitalRub)} (CAGR ${p.effectiveCagrPercent.toFixed(2)}%, налог ${rub(p.totalTaxRub)})`,
    );
  }
  if (tax.iisRub !== undefined && tax.taxSavedRub !== undefined) {
    const iisTaxLabel = tax.iisExempt === false ? "НДФЛ по 363-ФЗ (досрочное закрытие)" : "НДФЛ 0";
    out.push(
      `- Места учёта: ИИС-3 ${rub(tax.iisRub)} (доход ${rub(tax.iisGrossIncomeRub ?? 0)}, ${iisTaxLabel}),`
      + ` обычный счёт ${rub(tax.bsRub ?? 0)} (доход ${rub(tax.bsGrossIncomeRub ?? 0)})`,
    );
    out.push(
      `- Экономия ИИС-3: ${rub(tax.taxSavedRub)} ₽/год`
      + ` (гипотеза «всё на БС»: ${rub(tax.taxIfAllOnRegularRub ?? 0)})`,
    );
  }
  out.push("");
  return out;
}

/** Текст заключения по структуре §16 (9 обязательных блоков). */
export function buildAdvisorReport(
  inputs: AdvisorInputs,
  allocation: Allocation,
  summary: PortfolioSummary,
  binding: StopBinding,
  tax: AdvisorTaxResult,
  yieldCeiling: YieldCeilingResult,
  projection?: AdvisorProjectionResult | null,
): string {
  const lines: string[] = [];

  lines.push("=== ЗАКЛЮЧЕНИЕ WEALTH-АДВИЗОРА (методика v4.0) ===");
  lines.push("РЕЖИМ A: ПОЛНЫЙ ПЛАН И СТРУКТУРА ПОРТФЕЛЯ (§16)");
  lines.push("");

  lines.push("1. ПРОВЕРЕННЫЕ ДАННЫЕ И ИСТОЧНИКИ [факт]:");
  lines.push(`- Ключевая ставка ЦБ: ${inputs.keyRatePercent.toFixed(1)}% [cbr.ru, live]`);
  lines.push("- Кривая ОФЗ 3–5 лет: YTM ~15.2% [MOEX ISS, 2026-10]");
  lines.push("- Госсектор IMOEX: ~26% без Сбера / ~40% с ним [MOEX ISS, 12.10.2026]");
  lines.push("");

  lines.push("2. ДОПУЩЕНИЯ [модель]:");
  lines.push("- Налоговое резидентство РФ (до подтверждения клиентом)");
  lines.push(`- Капитал ${rub(inputs.capitalRub)}, горизонт ${inputs.horizonYears} лет`);
  lines.push(`- Максимальная ключевая ставка года ${inputs.maxKeyRateOfYearPercent}% (льгота вкладов)`);
  lines.push("");

  lines.push("3. РЕКОМЕНДУЕМАЯ СТРУКТУРА ПОРТФЕЛЯ:");
  for (const id of ASSET_ORDER) {
    const share = allocation[id] ?? 0;
    if (share === 0) continue;
    const def = ASSET_CLASSES[id];
    lines.push(
      `- ${def.nameRu}: ${share}% (${rub((inputs.capitalRub * share) / 100)}) — ${def.instrumentsRu} [${def.sourceTag}]`,
    );
  }
  lines.push(`Ожидаемая доходность брутто: ~${summary.weightedYieldGross.toFixed(2)}% годовых (μ(H) по §6.1).`);
  lines.push(`Гос-экспозиция портфеля: ~${summary.stateExposurePercent}% (§13).`);
  lines.push("");

  lines.push(...formatTaxSectionLines(tax, projection));

  lines.push("5. СТРЕСС-ТЕСТИРОВАНИЕ И СТОП-СВЯЗКА (§7, §9):");
  lines.push(`- Худший сценарий: «${binding.worstScenarioTitleRu}», просадка ${binding.worstDrawdownPercent}%`);
  lines.push(`- Стоп-триггер: ${inputs.stopPercent}% (порог с буфером ${binding.effectiveThresholdPercent}%)`);
  lines.push(
    `- Результат: ${binding.passes
      ? "стресс-связка ВЫПОЛНЯЕТСЯ"
      : `НЕ ВЫПОЛНЯЕТСЯ — ${binding.verdictRu}`}`,
  );
  lines.push("");

  lines.push("6. ПОТОЛОК ДОХОДНОСТИ (§6):");
  lines.push(
    `- Честный потолок внутри стопа: ${yieldCeiling.honestCeilingGrossPercent}% брутто`
    + ` (запрошено ${yieldCeiling.requestedYieldPercent}%`
    + `${yieldCeiling.isContradictingStop ? " — противоречит стопу)" : " — совместимо)"}`,
  );
  lines.push(
    `- Плечо 1.4×: ${yieldCeiling.leverageGrossPercent}% брутто,`
    + ` но худший стресс ${yieldCeiling.leverageWorstStressPercent}% — пробой стопа`,
  );
  lines.push("");

  lines.push("7. ШАГИ ИСПОЛНЕНИЯ [проверить]:");
  const iisStep = tax.iisOpenYear
    ? `Открыть ИИС-3 в ${tax.iisOpenYear} году (мин. срок ${tax.iisMinYears ?? IIS3_MIN_YEARS} лет, льгота с ${tax.iisUnlockYear})`
    : `Открыть ИИС-3 до ${IIS3_DEADLINE_RU} (последний год)`;
  lines.push(`- ${iisStep}`);
  lines.push("- ОФЗ — лимитными заявками; проверить комиссии брокера на замещающие и золото");
  lines.push("");

  lines.push("8. ТРИГГЕРЫ ПЕРЕСМОТРА:");
  lines.push("- Отклонение долей ±5 п.п.; изменение ключевой ≥2 п.п.; просадка к стоп − буфер");
  lines.push("");

  lines.push(`Приоритеты: ${PRIORITY_CHAIN_RU}.`);
  lines.push("");
  lines.push(ADVISOR_DISCLAIMER_RU);

  return lines.join("\n");
}
